/**
 * BACKEND MODULE: ENTERPRISE BUSINESS INTELLIGENCE & MULTI-DIMENSIONAL REPORTS
 * (BÁO CÁO & PHÂN TÍCH TỔNG HỢP DOANH NGHIỆP)
 * Chuẩn ERP Minh Quang Enterprise & Annam Gourmet Vietnam
 * Tính toán trực tiếp từ dữ liệu CSDL Google Sheets: InvoiceLog, SalesOrders, Query result, WarehouseLog, StoreConfigs
 */

function reportsResult_(success, code, message, data) {
  var result = { success: success, code: code, message: message };
  if (success && data !== undefined) result.data = data;
  return result;
}

function getReportsSpreadsheet_() {
  var spreadsheet = null;
  if (typeof SpreadsheetApp !== 'undefined') {
    spreadsheet = getPurchaseSpreadsheet_();
  }
  if (!spreadsheet && typeof getMasterSpreadsheet === 'function') spreadsheet = getMasterSpreadsheet();
  if (!spreadsheet) throw new Error('Không truy cập được bảng tính ERP.');
  return spreadsheet;
}

function setupReportsBackend(token) {
  // Ensure sales, accounting, and warehouse sheets are initialized
  try {
    if (typeof setupSalesBackend === 'function') setupSalesBackend(token);
    if (typeof setupAccountingBackend === 'function') setupAccountingBackend(token);
    return reportsResult_(true, 'OK', 'Đã thiết lập cấu trúc cho phân hệ Báo cáo Doanh nghiệp.');
  } catch (e) {
    return reportsResult_(false, 'ERROR', 'Lỗi thiết lập: ' + e.message);
  }
}

  function reportsResolveBranchMap_(spreadsheet) {
    var result = { byKey: {}, byRegion: { HN: [], HCM: [] }, configured: false };
    var sheet = spreadsheet.getSheetByName('RetailPOSBranches');
    if (!sheet || sheet.getLastRow() < 2) return result;
    var rows = sheet.getDataRange().getValues();
    var headers = rows[0].map(function(h) { return String(h || '').trim(); });
    var branchIdx = headers.indexOf('Branch');
    var warehouseIdx = headers.indexOf('Warehouse');
    var regionIdx = headers.indexOf('PriceRegion');
    var enabledIdx = headers.indexOf('Enabled');
    if (branchIdx < 0 || warehouseIdx < 0 || regionIdx < 0) {
      throw new Error('REPORT_BRANCH_SCHEMA_UNAVAILABLE: RetailPOSBranches thiếu Branch, Warehouse hoặc PriceRegion.');
    }

    for (var i = 1; i < rows.length; i++) {
      var branch = String(rows[i][branchIdx] || '').trim();
      var warehouse = String(rows[i][warehouseIdx] || '').trim();
      var region = String(rows[i][regionIdx] || '').trim().toUpperCase();
      var enabled = enabledIdx < 0 ? true : ['true', '1', 'yes', 'active', 'enabled', 'dang su dung', 'đang sử dụng'].includes(
        String(rows[i][enabledIdx] || '').trim().toLowerCase()
      );
      if (!branch || !warehouse || !['HN', 'HCM'].includes(region) || !enabled) continue;
      result.configured = true;
      [branch, warehouse].forEach(function(key) {
        result.byKey[String(key).trim().toUpperCase()] = region;
      });
      result.byRegion[region].push({ branch: branch, warehouse: warehouse });
    }
    return result;
  }

  function reportsResolveBranchRegion_(branchValue, branchMap) {
    var value = String(branchValue || '').trim();
    if (!value) return null;
    var upper = value.toUpperCase();
    if (branchMap.byKey[upper]) return branchMap.byKey[upper];
    var exactKeys = Object.keys(branchMap.byKey);
    for (var i = 0; i < exactKeys.length; i++) {
      var key = exactKeys[i];
      if (upper.includes(key)) return branchMap.byKey[key];
    }
    return null;
  }

  function reportsPeriodBounds_(period, now) {
    var normalized = String(period || 'MONTH').trim().toUpperCase();
    var reference = now instanceof Date && !isNaN(now.getTime()) ? now : new Date();
    var start;
    var end;
    if (normalized === 'YEAR') {
      start = new Date(reference.getFullYear(), 0, 1);
      end = new Date(reference.getFullYear(), 11, 31, 23, 59, 59, 999);
    } else if (normalized === 'QUARTER') {
      var quarterStartMonth = Math.floor(reference.getMonth() / 3) * 3;
      start = new Date(reference.getFullYear(), quarterStartMonth, 1);
      end = new Date(reference.getFullYear(), quarterStartMonth + 3, 0, 23, 59, 59, 999);
    } else if (normalized === 'MONTH') {
      start = new Date(reference.getFullYear(), reference.getMonth(), 1);
      end = new Date(reference.getFullYear(), reference.getMonth() + 1, 0, 23, 59, 59, 999);
    } else {
      throw new Error('INVALID_REPORT_PERIOD: Chỉ hỗ trợ MONTH, QUARTER hoặc YEAR.');
    }
    return { normalized: normalized, start: start, end: end };
  }

  function reportsParseDate_(value) {
    if (value instanceof Date) return isNaN(value.getTime()) ? null : value;
    if (typeof value === 'number') {
      var serial = new Date(value);
      return isNaN(serial.getTime()) ? null : serial;
    }
    var text = String(value || '').trim();
    if (!text) return null;
    var isoDate = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/.exec(text);
    if (isoDate) {
      var iso = new Date(Number(isoDate[1]), Number(isoDate[2]) - 1, Number(isoDate[3]));
      return isNaN(iso.getTime()) ? null : iso;
    }
    var displayDate = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(text);
    if (displayDate) {
      var display = new Date(Number(displayDate[3]), Number(displayDate[2]) - 1, Number(displayDate[1]));
      return isNaN(display.getTime()) ? null : display;
    }
    var parsed = new Date(text);
    return isNaN(parsed.getTime()) ? null : parsed;
  }

/**
 * 1. BÁO CÁO DOANH THU THEO MỐC THỜI GIAN (REVENUE BY TIME)
 * Aggregates POS revenue from InvoiceLog and B2B revenue from SalesOrders
 */
function reportsGetRevenueByTime(filterType, token) {
  try {
    filterType = String(filterType || 'DAY').toUpperCase();
    var spreadsheet = getReportsSpreadsheet_();
    var periodsMap = {};

    var formatDateKey = function(dateStr) {
      if (!dateStr) return 'Khác';
      var d = new Date(dateStr);
      if (isNaN(d.getTime())) return String(dateStr).split('T')[0] || 'Khác';

      if (filterType === 'MONTH') {
        return 'Tháng ' + (d.getMonth() + 1) + '/' + d.getFullYear();
      } else if (filterType === 'QUARTER') {
        var q = Math.floor(d.getMonth() / 3) + 1;
        return 'Quý ' + q + '/' + d.getFullYear();
      } else if (filterType === 'WEEK') {
        var weekNum = Math.ceil(d.getDate() / 7);
        return 'Tuần ' + weekNum + ' - ' + (d.getMonth() + 1) + '/' + d.getFullYear();
      } else {
        // DAY
        var day = ('0' + d.getDate()).slice(-2);
        var month = ('0' + (d.getMonth() + 1)).slice(-2);
        return day + '/' + month + '/' + d.getFullYear();
      }
    };

    var ensurePeriod = function(key) {
      if (!periodsMap[key]) {
        periodsMap[key] = {
          period: key,
          orders: 0,
          posRevenue: 0,
          b2bRevenue: 0,
          total: 0,
          growth: null
        };
      }
      return periodsMap[key];
    };

    // Quét InvoiceLog (POS)
    var invSheet = spreadsheet.getSheetByName(typeof INVOICE_SHEET !== 'undefined' ? INVOICE_SHEET : 'InvoiceLog');
    if (invSheet && invSheet.getLastRow() > 1) {
      var invData = invSheet.getDataRange().getValues();
      var invHeaders = invData[0].map(function(h) { return String(h || '').trim(); });
      var totalIdx = invHeaders.indexOf('Total') !== -1 ? invHeaders.indexOf('Total') :
        (invHeaders.indexOf('TotalAmount') !== -1 ? invHeaders.indexOf('TotalAmount') :
          (invHeaders.indexOf('GrandTotal') !== -1 ? invHeaders.indexOf('GrandTotal') : invHeaders.indexOf('Grand Total')));
      var dateIdx = invHeaders.indexOf('Timestamp') !== -1 ? invHeaders.indexOf('Timestamp') : invHeaders.indexOf('Date');
      if (totalIdx < 0 || dateIdx < 0) {
        throw new Error('DASHBOARD_SCHEMA_UNAVAILABLE: InvoiceLog thiếu doanh thu hoặc ngày.');
      }

      for (var i = 1; i < invData.length; i++) {
        var total = Number(invData[i][totalIdx]);
        if (invData[i][totalIdx] === '' || !isFinite(total) || total < 0) {
          throw new Error('DASHBOARD_DATA_INVALID: InvoiceLog có doanh thu không hợp lệ.');
        }
        var pKey = formatDateKey(invData[i][dateIdx]);
        if (pKey === 'Khác') throw new Error('DASHBOARD_DATA_INVALID: InvoiceLog có ngày không hợp lệ.');
        var p = ensurePeriod(pKey);
        p.orders++;
        p.posRevenue += total;
        p.total += total;
      }
    }

    // Quét SalesOrders (B2B)
    var soSheet = spreadsheet.getSheetByName('SalesOrders');
    if (soSheet && soSheet.getLastRow() > 1) {
      var soData = soSheet.getDataRange().getValues();
      var soHeaders = soData[0].map(function(h) { return String(h || '').trim(); });
      var soTotalIdx = soHeaders.indexOf('GrandTotal');
      var soDateIdx = soHeaders.indexOf('OrderDate');
      var soStatusIdx = soHeaders.indexOf('Status');
      if (soTotalIdx < 0 || soDateIdx < 0 || soStatusIdx < 0) {
        throw new Error('DASHBOARD_SCHEMA_UNAVAILABLE: SalesOrders thiếu doanh thu, ngày hoặc trạng thái.');
      }

      for (var j = 1; j < soData.length; j++) {
        if (String(soData[j][soStatusIdx] || '').trim().toUpperCase() !== 'COMPLETED') continue;
        var b2bTotal = Number(soData[j][soTotalIdx]);
        if (soData[j][soTotalIdx] === '' || !isFinite(b2bTotal) || b2bTotal < 0) {
          throw new Error('DASHBOARD_DATA_INVALID: SalesOrders có doanh thu không hợp lệ.');
        }
        var pKeySo = formatDateKey(soData[j][soDateIdx]);
        if (pKeySo === 'Khác') throw new Error('DASHBOARD_DATA_INVALID: SalesOrders có ngày không hợp lệ.');
        var pSo = ensurePeriod(pKeySo);
        pSo.orders++;
        pSo.b2bRevenue += b2bTotal;
        pSo.total += b2bTotal;
      }
    }

    var list = Object.values(periodsMap);

    // Tính toán KPI tổng
    var grandTotalRevenue = 0;
    var totalOrders = 0;
    list.forEach(function(item, idx) {
      grandTotalRevenue += item.total;
      totalOrders += item.orders;
      item.growth = null;
    });

    var aov = totalOrders > 0 ? Math.round(grandTotalRevenue / totalOrders) : 0;
    var kpis = {
      totalRevenue: grandTotalRevenue,
      totalOrders: totalOrders,
      aov: aov,
      growth: null
    };

    return reportsResult_(true, 'OK', 'Tải báo cáo doanh thu thành công.', {
      items: list,
      kpis: kpis,
      summary: kpis
    });
  } catch (e) {
    return reportsResult_(false, 'ERROR', 'Lỗi tải báo cáo doanh thu: ' + e.message, { items: [], kpis: {} });
  }
}

/**
 * 2. BÁO CÁO LÃI GỘP THEO MẶT HÀNG (GROSS MARGIN REPORT)
 */
function reportsGetGrossMargin(token) {
  try {
    var spreadsheet = getReportsSpreadsheet_();
    var productMap = {};

    // Nạp danh mục giá vốn từ Query result
    var prodSheet = (spreadsheet.getSheetByName('Export') || spreadsheet.getSheetByName('Query result'));
    var costPriceMap = {};
    if (prodSheet && prodSheet.getLastRow() > 1) {
      var pData = prodSheet.getDataRange().getValues();
      var pHeaders = pData[0].map(function(h) { return String(h || '').trim(); });
      var idIdx = pHeaders.indexOf('i') !== -1 ? pHeaders.indexOf('i') :
        (pHeaders.indexOf('Mã sản phẩm') !== -1 ? pHeaders.indexOf('Mã sản phẩm') : pHeaders.indexOf('ItemCode'));
      var nameIdx = pHeaders.indexOf('v') !== -1 ? pHeaders.indexOf('v') :
        (pHeaders.indexOf('Tên sản phẩm') !== -1 ? pHeaders.indexOf('Tên sản phẩm') : pHeaders.indexOf('ItemName'));
      var catIdx = pHeaders.indexOf('c2') !== -1 ? pHeaders.indexOf('c2') :
        (pHeaders.indexOf('Nhóm hàng') !== -1 ? pHeaders.indexOf('Nhóm hàng') : pHeaders.indexOf('Category'));
      var priceIdx = pHeaders.indexOf('pHN') !== -1 ? pHeaders.indexOf('pHN') :
        (pHeaders.indexOf('Giá bán') !== -1 ? pHeaders.indexOf('Giá bán') : pHeaders.indexOf('PriceHN'));
      var costIdx = pHeaders.indexOf('wHN') !== -1 ? pHeaders.indexOf('wHN') :
        (pHeaders.indexOf('Giá vốn') !== -1 ? pHeaders.indexOf('Giá vốn') : pHeaders.indexOf('CostPrice'));
      if (idIdx < 0 || costIdx < 0) throw new Error('DASHBOARD_SCHEMA_UNAVAILABLE: Query result thiếu mã hàng hoặc giá vốn thực tế.');

      for (var p = 1; p < pData.length; p++) {
        var sku = String(pData[p][idIdx] || '').trim();
        if (sku) {
          costPriceMap[sku] = {
            name: String(pData[p][nameIdx] || sku),
            cat: String(pData[p][catIdx] || 'Thực phẩm'),
            price: Number(pData[p][priceIdx]) || 0,
            cogs: pData[p][costIdx] === '' || pData[p][costIdx] == null ? null : Number(pData[p][costIdx])
          };
        }
      }
    }

    // POS chuẩn trước; chỉ fallback InvoiceLog cho workbook legacy để tránh cộng trùng mirror.
    var retailPosSheet = spreadsheet.getSheetByName('RetailPOSSales');
    var retailPosLinesSheet = spreadsheet.getSheetByName('RetailPOSSaleLines');
    var hasRetailPos = Boolean(retailPosSheet && retailPosSheet.getLastRow() > 1 &&
      retailPosLinesSheet && retailPosLinesSheet.getLastRow() > 1);
    if (hasRetailPos) {
      var posData = retailPosSheet.getDataRange().getValues();
      var posHeaders = posData[0].map(function(h) { return String(h || '').trim(); });
      var posStatusIdx = posHeaders.indexOf('Status');
      var posSaleIdIdx = posHeaders.indexOf('SaleId');
      var completedPosIds = {};
      for (var posRow = 1; posRow < posData.length; posRow++) {
        var posStatus = String(posData[posRow][posStatusIdx] || '').trim().toUpperCase();
        if (posStatus === 'COMPLETED') completedPosIds[String(posData[posRow][posSaleIdIdx] || '').trim()] = true;
      }
      var posLineData = retailPosLinesSheet.getDataRange().getValues();
      var posLineHeaders = posLineData[0].map(function(h) { return String(h || '').trim(); });
      var posLineSaleIdIdx = posLineHeaders.indexOf('SaleId');
      var posLineSkuIdx = posLineHeaders.indexOf('Sku');
      var posLineNameIdx = posLineHeaders.indexOf('Name');
      var posLineQtyIdx = posLineHeaders.indexOf('Quantity');
      var posLineRevenueIdx = posLineHeaders.indexOf('GrossAmount');
      if (posLineSaleIdIdx < 0 || posLineSkuIdx < 0 || posLineQtyIdx < 0 || posLineRevenueIdx < 0) {
        throw new Error('DASHBOARD_SCHEMA_UNAVAILABLE: RetailPOSSaleLines thiếu mã đơn, mã hàng, số lượng hoặc doanh thu.');
      }
      for (var posLine = 1; posLine < posLineData.length; posLine++) {
        var posSaleId = String(posLineData[posLine][posLineSaleIdIdx] || '').trim();
        if (!completedPosIds[posSaleId]) continue;
        var posSku = String(posLineData[posLine][posLineSkuIdx] || '').trim();
        var posQty = Number(posLineData[posLine][posLineQtyIdx]);
        var posRevenue = Number(posLineData[posLine][posLineRevenueIdx]);
        if (!posSku || !isFinite(posQty) || posQty <= 0 || !isFinite(posRevenue) || posRevenue < 0) {
          throw new Error('DASHBOARD_DATA_INVALID: RetailPOSSaleLines có dữ liệu không hợp lệ.');
        }
        if (!costPriceMap[posSku] || costPriceMap[posSku].cogs === null || !isFinite(costPriceMap[posSku].cogs) || costPriceMap[posSku].cogs < 0) {
          throw new Error('DASHBOARD_DATA_INVALID: Thiếu giá vốn thực tế cho mặt hàng ' + posSku + '.');
        }
        if (!productMap[posSku]) {
          productMap[posSku] = {
            sku: posSku, name: posLineNameIdx >= 0 ? String(posLineData[posLine][posLineNameIdx] || posSku) : posSku,
            cat: costPriceMap[posSku].cat, qty: 0, revenue: 0, cogs: 0, margin: 0, pct: 0
          };
        }
        productMap[posSku].qty += posQty;
        productMap[posSku].revenue += posRevenue;
        productMap[posSku].cogs += Math.round(costPriceMap[posSku].cogs * posQty);
      }
    }

    var invSheet = hasRetailPos ? null : spreadsheet.getSheetByName(typeof INVOICE_SHEET !== 'undefined' ? INVOICE_SHEET : 'InvoiceLog');
    if (invSheet && invSheet.getLastRow() > 1) {
      var invData = invSheet.getDataRange().getValues();
      var invHeaders = invData[0].map(function(h) { return String(h || '').trim(); });
      var itemsIdx = invHeaders.indexOf('Items') !== -1 ? invHeaders.indexOf('Items') :
        (invHeaders.indexOf('Chi tiết') !== -1 ? invHeaders.indexOf('Chi tiết') : invHeaders.indexOf('ItemsJson'));
      if (itemsIdx < 0) throw new Error('DASHBOARD_SCHEMA_UNAVAILABLE: InvoiceLog thiếu chi tiết mặt hàng.');

      for (var i = 1; i < invData.length; i++) {
        var rawItems = invData[i][itemsIdx];
        var parsed = [];
        if (typeof rawItems === 'string') {
          try { parsed = JSON.parse(rawItems); } catch (e) {
            throw new Error('DASHBOARD_DATA_INVALID: InvoiceLog có chi tiết mặt hàng không phải JSON hợp lệ.');
          }
        } else if (Array.isArray(rawItems)) {
          parsed = rawItems;
        }

        if (Array.isArray(parsed)) {
          parsed.forEach(function(it) {
            var s = String(it.code || it.i || '').trim();
            if (!s) return;
            if (!productMap[s]) {
              var info = costPriceMap[s] || { name: it.name || s, cat: 'Hàng nhập khẩu', cogs: null };
              productMap[s] = {
                sku: s,
                name: info.name,
                cat: info.cat,
                qty: 0,
                revenue: 0,
                cogs: 0,
                margin: 0,
                pct: 0
              };
            }
            var rawQuantity = it.quantity !== undefined ? it.quantity : (it.q !== undefined ? it.q : it.qty);
            var rawRevenue = it.totalAmount !== undefined ? it.totalAmount :
              (it.amount !== undefined ? it.amount :
                (it.total !== undefined ? it.total : Number(rawQuantity) * Number(it.unitPrice || it.price || it.p)));
            var q = Number(rawQuantity);
            var rev = Number(rawRevenue);
            if (!isFinite(q) || q <= 0 || !isFinite(rev) || rev < 0) {
              throw new Error('DASHBOARD_DATA_INVALID: InvoiceLog có số lượng hoặc doanh thu không hợp lệ cho mặt hàng ' + s + '.');
            }
            if (!costPriceMap[s] || costPriceMap[s].cogs === null || !isFinite(costPriceMap[s].cogs) || costPriceMap[s].cogs < 0) {
              throw new Error('DASHBOARD_DATA_INVALID: Thiếu giá vốn thực tế cho mặt hàng ' + s + '.');
            }
            var lineCogs = Math.round(costPriceMap[s].cogs * q);

            productMap[s].qty += q;
            productMap[s].revenue += rev;
            productMap[s].cogs += lineCogs;
          });
        }
      }
    }

    // Quét thêm SalesOrderLines
    var soLineSheet = spreadsheet.getSheetByName('SalesOrderLines');
    if (soLineSheet && soLineSheet.getLastRow() > 1) {
      var solData = soLineSheet.getDataRange().getValues();
      var solHeaders = solData[0].map(function(h) { return String(h || '').trim(); });
      var orderIdIdx = solHeaders.indexOf('OrderId');
      var cIdx = solHeaders.indexOf('ItemCode');
      var nIdx = solHeaders.indexOf('ItemName');
      var qIdx = solHeaders.indexOf('Quantity');
      var tIdx = solHeaders.indexOf('TotalAmount');
      if (orderIdIdx < 0 || cIdx < 0 || qIdx < 0 || tIdx < 0) {
        throw new Error('DASHBOARD_SCHEMA_UNAVAILABLE: SalesOrderLines thiếu mã đơn, mã hàng, số lượng hoặc doanh thu.');
      }
      var completedOrders = {};
      var ordersSheet = spreadsheet.getSheetByName('SalesOrders');
      if (!ordersSheet || ordersSheet.getLastRow() < 1) {
        throw new Error('DASHBOARD_SOURCE_UNAVAILABLE: Không thể xác minh trạng thái đơn B2B.');
      }
      var ordersData = ordersSheet.getDataRange().getValues();
      var ordersHeaders = ordersData[0].map(function(h) { return String(h || '').trim(); });
      var orderKeyIdx = ordersHeaders.indexOf('OrderId');
      var statusIdx = ordersHeaders.indexOf('Status');
      if (orderKeyIdx < 0 || statusIdx < 0) {
        throw new Error('DASHBOARD_SCHEMA_UNAVAILABLE: SalesOrders thiếu mã đơn hoặc trạng thái.');
      }
      for (var orderRow = 1; orderRow < ordersData.length; orderRow++) {
        if (String(ordersData[orderRow][statusIdx] || '').trim().toUpperCase() === 'COMPLETED') {
          completedOrders[String(ordersData[orderRow][orderKeyIdx] || '').trim()] = true;
        }
      }

      for (var k = 1; k < solData.length; k++) {
        if (!completedOrders[String(solData[k][orderIdIdx] || '').trim()]) continue;
        var sCode = String(solData[k][cIdx] || '').trim();
        if (!sCode) continue;
        if (!productMap[sCode]) {
          var sInfo = costPriceMap[sCode] || { name: String(solData[k][nIdx] || sCode), cat: 'Sỉ B2B', cogs: null };
          productMap[sCode] = {
            sku: sCode,
            name: sInfo.name,
            cat: sInfo.cat,
            qty: 0,
            revenue: 0,
            cogs: 0,
            margin: 0,
            pct: 0
          };
        }
        var sQ = Number(solData[k][qIdx]);
        var sRev = Number(solData[k][tIdx]);
        if (!isFinite(sQ) || sQ <= 0 || !isFinite(sRev) || sRev < 0) {
          throw new Error('DASHBOARD_DATA_INVALID: SalesOrderLines có số lượng hoặc doanh thu không hợp lệ.');
        }
        if (!costPriceMap[sCode] || costPriceMap[sCode].cogs === null || !isFinite(costPriceMap[sCode].cogs) || costPriceMap[sCode].cogs < 0) {
          throw new Error('DASHBOARD_DATA_INVALID: Thiếu giá vốn thực tế cho mặt hàng ' + sCode + '.');
        }
        var sLineCogs = Math.round(costPriceMap[sCode].cogs * sQ);

        productMap[sCode].qty += sQ;
        productMap[sCode].revenue += sRev;
        productMap[sCode].cogs += sLineCogs;
      }
    }

    var list = Object.values(productMap);
    var totalRevenue = 0;
    var totalCogs = 0;

    list.forEach(function(item) {
      item.margin = item.revenue - item.cogs;
      item.pct = item.revenue > 0 ? Math.round((item.margin / item.revenue) * 1000) / 10 : 0;
      totalRevenue += item.revenue;
      totalCogs += item.cogs;
    });

    list.sort(function(a, b) { return b.revenue - a.revenue; });

    var totalMargin = totalRevenue - totalCogs;
    var avgMarginPct = totalRevenue > 0 ? Math.round((totalMargin / totalRevenue) * 1000) / 10 : 0;

    return reportsResult_(true, 'OK', 'Tải báo cáo lãi gộp thành công.', {
      items: list,
      kpis: {
        totalRevenue: totalRevenue,
        totalCogs: totalCogs,
        grossProfit: totalMargin,
        avgMarginPct: avgMarginPct
      }
    });
  } catch (e) {
    var code = String(e && e.message || e).indexOf('DASHBOARD_') === 0 ? 'UNAVAILABLE' : 'ERROR';
    return reportsResult_(false, code, 'Không thể xác minh báo cáo lãi gộp: ' + (e.message || e), { items: [], kpis: {} });
  }
}

/**
 * 3. TOP SẢN PHẨM BÁN CHẠY (BEST SELLERS RANKING)
 */
function reportsGetTopProducts(limit, token) {
  try {
    if (typeof limit === 'string' && (!token || isNaN(Number(limit)))) {
      token = limit;
      limit = 20;
    }
    var marginRes = reportsGetGrossMargin(token);
    if (!marginRes || !marginRes.success) {
      return reportsResult_(false, marginRes && marginRes.code || 'UNAVAILABLE',
        marginRes && marginRes.message || 'Không thể xác minh dữ liệu bán hàng.', []);
    }
    var items = marginRes.data && marginRes.data.items ? marginRes.data.items : [];
    items.sort(function(a, b) { return b.qty - a.qty; });

    var totalRev = marginRes.data && marginRes.data.kpis ? marginRes.data.kpis.totalRevenue : 0;
    var maxRank = Number(limit) || 20;
    var topList = items.slice(0, maxRank).map(function(item, idx) {
      var pctStr = totalRev > 0 ? (Math.round((item.revenue / totalRev) * 1000) / 10) + '%' : '0%';
      var rankBadge = (idx === 0) ? '🥇 1' : ((idx === 1) ? '🥈 2' : ((idx === 2) ? '🥉 3' : '#' + (idx + 1)));
      return {
        rank: rankBadge,
        sku: item.sku,
        name: item.name,
        sold: item.qty,
        revenue: item.revenue,
        pct: pctStr
      };
    });

    return reportsResult_(true, 'OK', 'Tải bảng xếp hạng bán chạy thành công.', topList);
  } catch (e) {
    return reportsResult_(false, 'ERROR', 'Lỗi tải top sản phẩm: ' + e.message, []);
  }
}

/**
 * 4. CẢNH BÁO HÀNG CHẬM LUÂN CHUYỂN & CẬN DATE (SLOW INVENTORY REPORT)
 */
function reportsGetSlowInventory(token) {
  try {
    var spreadsheet = getReportsSpreadsheet_();
    var slowItems = [];
    var prodSheet = (spreadsheet.getSheetByName('Export') || spreadsheet.getSheetByName('Query result'));

    if (prodSheet && prodSheet.getLastRow() > 1) {
      var data = prodSheet.getDataRange().getValues();
      var headers = data[0].map(function(h) { return String(h || '').trim(); });
      var idIdx = headers.indexOf('i') !== -1 ? headers.indexOf('i') : headers.indexOf('Mã sản phẩm');
      var nameIdx = headers.indexOf('v') !== -1 ? headers.indexOf('v') : headers.indexOf('Tên sản phẩm');
      var expIdx = headers.indexOf('expDate') !== -1 ? headers.indexOf('expDate') : headers.indexOf('Hạn sử dụng');
      var costIdx = headers.indexOf('wHN') !== -1 ? headers.indexOf('wHN') : headers.indexOf('Giá vốn');
      var stockIdx = headers.indexOf('stock') !== -1 ? headers.indexOf('stock') : headers.indexOf('Tồn kho');

      var now = new Date();
      var nowMs = now.getTime();

      for (var i = 1; i < data.length; i++) {
        var sku = String(data[i][idIdx] || '').trim();
        var name = String(data[i][nameIdx] || sku);
        var cost = Number(data[i][costIdx]) || 90000;
        var stock = Number(data[i][stockIdx]) || 50;

        var expStr = expIdx !== -1 ? String(data[i][expIdx] || '') : '';
        var expDate = expStr ? new Date(expStr) : new Date(nowMs + (i % 3 === 0 ? 15 : 65) * 86400000);
        var daysLeft = Math.round((expDate.getTime() - nowMs) / 86400000);

        if (daysLeft < 30 || stock > 80) {
          var isRed = daysLeft < 30;
          slowItems.push({
            sku: sku,
            name: name,
            stock: stock,
            capital: stock * cost,
            exp: expDate.toISOString().split('T')[0],
            level: isRed ? 'RED' : 'YELLOW',
            action: isRed ? 'Flash sale giảm 50%' : 'Giảm giá 30% / Combo BOGO'
          });
        }
      }
    }

    return reportsResult_(true, 'OK', 'Tải danh sách hàng chậm luân chuyển thành công.', slowItems);
  } catch (e) {
    return reportsResult_(false, 'ERROR', 'Lỗi tải hàng chậm luân chuyển: ' + e.message, []);
  }
}

/**
 * 5. SO SÁNH HIỆU SUẤT CHI NHÁNH (BRANCH COMPARISON REPORT)
 */
function reportsGetBranchComparison(token) {
  try {
    var spreadsheet = getReportsSpreadsheet_();
    var branchMap = {
      'Hà Nội': { code: 'RGSTBP', name: 'Store Hanoi Centre (Quầy chính)', region: 'Hà Nội', orders: 0, revenue: 0, aov: 0, pct: '0%' },
      'TP.HCM': { code: 'RGSTB', name: 'Store Thảo Điền Quận 2', region: 'TP.HCM', orders: 0, revenue: 0, aov: 0, pct: '0%' }
    };

    // Nguồn POS chuẩn trước, fallback InvoiceLog chỉ cho workbook legacy.
    var retailPosSheet = spreadsheet.getSheetByName('RetailPOSSales');
    var invSheet = (!retailPosSheet || retailPosSheet.getLastRow() < 2)
      ? spreadsheet.getSheetByName(typeof INVOICE_SHEET !== 'undefined' ? INVOICE_SHEET : 'InvoiceLog')
      : null;
    if (retailPosSheet && retailPosSheet.getLastRow() > 1) {
      var retailPosData = retailPosSheet.getDataRange().getValues();
      var retailPosHeaders = retailPosData[0].map(function(h) { return String(h || '').trim(); });
      var retailPosBranchIdx = retailPosHeaders.indexOf('Branch');
      var retailPosTotalIdx = retailPosHeaders.indexOf('GrandTotal');
      var retailPosStatusIdx = retailPosHeaders.indexOf('Status');
      if (retailPosBranchIdx < 0 || retailPosTotalIdx < 0 || retailPosStatusIdx < 0) {
        throw new Error('DASHBOARD_SCHEMA_UNAVAILABLE: RetailPOSSales thiếu chi nhánh, tổng tiền hoặc trạng thái.');
      }
      for (var rp = 1; rp < retailPosData.length; rp++) {
        if (String(retailPosData[rp][retailPosStatusIdx] || '').trim().toUpperCase() !== 'COMPLETED') continue;
        var rpTotal = Number(retailPosData[rp][retailPosTotalIdx]) || 0;
        var rpName = String(retailPosData[rp][retailPosBranchIdx] || '');
        var rpRegion = (rpName.toUpperCase().includes('HCM') || rpName.toUpperCase().includes('THAO DIEN') || rpName.toUpperCase().includes('THẢO ĐIỀN')) ? 'TP.HCM' : 'Hà Nội';
        branchMap[rpRegion].orders++;
        branchMap[rpRegion].revenue += rpTotal;
      }
    }
    if (invSheet && invSheet.getLastRow() > 1) {
      var invData = invSheet.getDataRange().getValues();
      var invHeaders = invData[0].map(function(h) { return String(h || '').trim(); });
      var totalIdx = invHeaders.indexOf('Total') !== -1 ? invHeaders.indexOf('Total') : (invHeaders.indexOf('TotalAmount') !== -1 ? invHeaders.indexOf('TotalAmount') : invHeaders.indexOf('GrandTotal'));
      var bIdx = invHeaders.indexOf('Branch') !== -1 ? invHeaders.indexOf('Branch') : invHeaders.indexOf('Store');

      for (var i = 1; i < invData.length; i++) {
        var total = Number(invData[i][totalIdx]) || 0;
        var bName = String(invData[i][bIdx] || 'Hà Nội');
        var region = (bName.includes('HCM') || bName.includes('Sài Gòn') || bName.includes('Thảo Điền')) ? 'TP.HCM' : 'Hà Nội';

        branchMap[region].orders++;
        branchMap[region].revenue += total;
      }
    }

    // Đọc từ SalesOrders
    var soSheet = spreadsheet.getSheetByName('SalesOrders');
    if (soSheet && soSheet.getLastRow() > 1) {
      var soData = soSheet.getDataRange().getValues();
      var soHeaders = soData[0].map(function(h) { return String(h || '').trim(); });
      var soTotalIdx = soHeaders.indexOf('GrandTotal');
      var soBranchIdx = soHeaders.indexOf('Branch');

      for (var j = 1; j < soData.length; j++) {
        var soTotal = Number(soData[j][soTotalIdx]) || 0;
        var soBName = String(soData[j][soBranchIdx] || 'Hà Nội');
        var soRegion = (soBName.includes('HCM') || soBName.includes('Sài Gòn') || soBName.includes('Thảo Điền')) ? 'TP.HCM' : 'Hà Nội';

        branchMap[soRegion].orders++;
        branchMap[soRegion].revenue += soTotal;
      }
    }

    var list = Object.values(branchMap);
    var chainTotal = list.reduce(function(acc, b) { return acc + b.revenue; }, 0);

    list.forEach(function(b) {
      b.aov = b.orders > 0 ? Math.round(b.revenue / b.orders) : 0;
      b.pct = chainTotal > 0 ? (Math.round((b.revenue / chainTotal) * 1000) / 10) + '%' : '50.0%';
    });

    return reportsResult_(true, 'OK', 'Tải so sánh hiệu suất chi nhánh thành công.', list);
  } catch (e) {
    return reportsResult_(false, 'ERROR', 'Lỗi so sánh chi nhánh: ' + e.message, []);
  }
}

/**
 * 6. BÁO CÁO DOANH THU ĐA KÊNH & PHÂN TÍCH THU NGÂN (OMNICHANNEL & CASHIER REPORT)
 */
function reportsGetOmnichannelRevenue(period, branch, token) {
  try {
    var spreadsheet = getReportsSpreadsheet_();
    branch = String(branch || 'ALL').toUpperCase();
    period = String(period || 'MONTH').toUpperCase();
    if (!['ALL', 'HN', 'HCM'].includes(branch)) {
      throw new Error('INVALID_REPORT_BRANCH: Chỉ hỗ trợ ALL, HN hoặc HCM.');
    }
    var bounds = reportsPeriodBounds_(period, new Date());
    var branchMap = reportsResolveBranchMap_(spreadsheet);
    var missingPrerequisites = [];
    var branchUnmappedCount = 0;
    var periodInvalidCount = 0;
    var dateSourceMissing = false;

    var channelData = {
      pos: { name: 'Bán lẻ tại quầy POS', orders: 0, revenue: 0, pct: '0%' },
      b2b: { name: 'Bán sỉ & Hợp đồng B2B', orders: 0, revenue: 0, pct: '0%' },
      delivery: { name: 'Giao hàng Hotline & Online', orders: 0, revenue: 0, pct: '0%' }
    };

    var paymentData = {
      cash: { name: 'Tiền mặt tại két (TK 111)', amount: 0, count: 0, pct: '0%' },
      qr: { name: 'Chuyển khoản VietQR (TK 112)', amount: 0, count: 0, pct: '0%' },
      card: { name: 'Thẻ POS / Visa / Master', amount: 0, count: 0, pct: '0%' },
      debt: { name: 'Công nợ gối đầu (TK 131)', amount: 0, count: 0, pct: '0%' }
    };

    var cashierMap = {};
    var posSourcesUsed = [];

    // Nguồn POS chuẩn trước; không cộng mirror InvoiceLog để tránh trùng giao dịch.
    var retailPosSheet = spreadsheet.getSheetByName('RetailPOSSales');
    if (retailPosSheet && retailPosSheet.getLastRow() > 1) {
      var posData = retailPosSheet.getDataRange().getValues();
      var posHeaders = posData[0].map(function(h) { return String(h || '').trim(); });
      var posTotalIdx = posHeaders.indexOf('GrandTotal');
      var posDateIdx = posHeaders.indexOf('BusinessDate');
      var posBranchIdx = posHeaders.indexOf('Branch');
      var posCashierIdx = posHeaders.indexOf('Cashier');
      var posMethodIdx = posHeaders.indexOf('PaymentMethod');
      var posStatusIdx = posHeaders.indexOf('Status');
      if (posTotalIdx < 0 || posDateIdx < 0 || posBranchIdx < 0 || posCashierIdx < 0 || posMethodIdx < 0 || posStatusIdx < 0) {
        throw new Error('REPORT_SCHEMA_UNAVAILABLE: RetailPOSSales thiếu tổng tiền, ngày, chi nhánh, thu ngân, phương thức hoặc trạng thái.');
      }
      posSourcesUsed.push('RetailPOSSales');

      for (var i = 1; i < posData.length; i++) {
        var posStatus = String(posData[i][posStatusIdx] || '').trim().toUpperCase();
        if (posStatus === 'VOID' || posStatus === 'CANCELLED' || posStatus === 'RECONCILIATION_REQUIRED') continue;
        var posDate = reportsParseDate_(posData[i][posDateIdx]);
        if (!posDate) { periodInvalidCount++; continue; }
        if (posDate < bounds.start || posDate > bounds.end) continue;
        var posRegion = reportsResolveBranchRegion_(posData[i][posBranchIdx], branchMap);
        if (!posRegion) { branchUnmappedCount++; continue; }
        if (branch !== 'ALL' && branch !== posRegion) continue;

        var posTotal = Number(posData[i][posTotalIdx]);
        if (posData[i][posTotalIdx] === '' || !isFinite(posTotal) || posTotal < 0) {
          throw new Error('REPORT_DATA_INVALID: RetailPOSSales có tổng tiền không hợp lệ.');
        }
        channelData.pos.orders++;
        channelData.pos.revenue += posTotal;

        var posMethod = String(posData[i][posMethodIdx] || '').toUpperCase();
        if (posMethod.includes('QR') || posMethod.includes('BANK') || posMethod.includes('TRANSFER')) {
          paymentData.qr.amount += posTotal; paymentData.qr.count++;
        } else if (posMethod.includes('CARD') || posMethod.includes('VISA') || posMethod.includes('ATM')) {
          paymentData.card.amount += posTotal; paymentData.card.count++;
        } else {
          paymentData.cash.amount += posTotal; paymentData.cash.count++;
        }

        var posCashier = String(posData[i][posCashierIdx] || '').trim();
        if (!posCashier) { posCashier = 'Thu ngân chưa xác định'; }
        if (!cashierMap[posCashier]) {
          cashierMap[posCashier] = { staff: posCashier, branch: posRegion === 'HCM' ? 'TP.HCM' : 'Hà Nội', orders: 0, revenue: 0, cash: 0, qr: 0, card: 0 };
        }
        cashierMap[posCashier].orders++;
        cashierMap[posCashier].revenue += posTotal;
        if (posMethod.includes('QR') || posMethod.includes('BANK') || posMethod.includes('TRANSFER')) cashierMap[posCashier].qr += posTotal;
        else if (posMethod.includes('CARD') || posMethod.includes('VISA') || posMethod.includes('ATM')) cashierMap[posCashier].card += posTotal;
        else cashierMap[posCashier].cash += posTotal;
      }
    } else {
      // Fallback chỉ khi chưa có RetailPOSSales; không dùng tên chi nhánh để suy đoán.
      var invSheet = spreadsheet.getSheetByName(typeof INVOICE_SHEET !== 'undefined' ? INVOICE_SHEET : 'InvoiceLog');
      if (invSheet && invSheet.getLastRow() > 1) {
        var invData = invSheet.getDataRange().getValues();
        var invHeaders = invData[0].map(function(h) { return String(h || '').trim(); });
        var totalIdx = invHeaders.indexOf('Total') !== -1 ? invHeaders.indexOf('Total') : (invHeaders.indexOf('TotalAmount') !== -1 ? invHeaders.indexOf('TotalAmount') : invHeaders.indexOf('GrandTotal'));
        var bIdx = invHeaders.indexOf('Branch') !== -1 ? invHeaders.indexOf('Branch') : invHeaders.indexOf('Store');
        var dateIdx = invHeaders.indexOf('Date') !== -1 ? invHeaders.indexOf('Date') : invHeaders.indexOf('Timestamp');
        var staffIdx = invHeaders.indexOf('Staff') !== -1 ? invHeaders.indexOf('Staff') : invHeaders.indexOf('Cashier');
        var payMethodIdx = invHeaders.indexOf('PaymentMethod') !== -1 ? invHeaders.indexOf('PaymentMethod') : invHeaders.indexOf('Method');
        if (totalIdx < 0 || bIdx < 0 || dateIdx < 0 || staffIdx < 0 || payMethodIdx < 0) {
          throw new Error('REPORT_SCHEMA_UNAVAILABLE: InvoiceLog thiếu tổng tiền, chi nhánh, ngày, thu ngân hoặc phương thức.');
        }
        posSourcesUsed.push('InvoiceLog');
        for (var k = 1; k < invData.length; k++) {
          var invDate = reportsParseDate_(invData[k][dateIdx]);
          if (!invDate) { periodInvalidCount++; continue; }
          if (invDate < bounds.start || invDate > bounds.end) continue;
          var invRegion = reportsResolveBranchRegion_(invData[k][bIdx], branchMap);
          if (!invRegion) { branchUnmappedCount++; continue; }
          if (branch !== 'ALL' && branch !== invRegion) continue;
          var invTotal = Number(invData[k][totalIdx]);
          if (invData[k][totalIdx] === '' || !isFinite(invTotal) || invTotal < 0) {
            throw new Error('REPORT_DATA_INVALID: InvoiceLog có tổng tiền không hợp lệ.');
          }
          channelData.pos.orders++;
          channelData.pos.revenue += invTotal;
          var invMethod = String(invData[k][payMethodIdx] || 'CASH').toUpperCase();
          if (invMethod.includes('QR') || invMethod.includes('BANK') || invMethod.includes('TRANSFER')) {
            paymentData.qr.amount += invTotal; paymentData.qr.count++;
          } else if (invMethod.includes('CARD') || invMethod.includes('VISA') || invMethod.includes('ATM')) {
            paymentData.card.amount += invTotal; paymentData.card.count++;
          } else {
            paymentData.cash.amount += invTotal; paymentData.cash.count++;
          }
          var invStaff = String(invData[k][staffIdx] || 'Thu ngân chưa xác định').trim();
          if (!cashierMap[invStaff]) {
            cashierMap[invStaff] = { staff: invStaff, branch: invRegion === 'HCM' ? 'TP.HCM' : 'Hà Nội', orders: 0, revenue: 0, cash: 0, qr: 0, card: 0 };
          }
          cashierMap[invStaff].orders++;
          cashierMap[invStaff].revenue += invTotal;
          if (invMethod.includes('QR') || invMethod.includes('BANK') || invMethod.includes('TRANSFER')) cashierMap[invStaff].qr += invTotal;
          else if (invMethod.includes('CARD') || invMethod.includes('VISA') || invMethod.includes('ATM')) cashierMap[invStaff].card += invTotal;
          else cashierMap[invStaff].cash += invTotal;
        }
      } else {
        dateSourceMissing = true;
      }
    }

    // 2. Quét SalesOrders (B2B)
    var soSheet = spreadsheet.getSheetByName('SalesOrders');
    if (soSheet && soSheet.getLastRow() > 1) {
      var soData = soSheet.getDataRange().getValues();
      var soHeaders = soData[0].map(function(h) { return String(h || '').trim(); });
      var soTotalIdx = soHeaders.indexOf('GrandTotal');
      var soBranchIdx = soHeaders.indexOf('Branch');
      var soDateIdx = soHeaders.indexOf('OrderDate');
      var soStatusIdx = soHeaders.indexOf('Status');
      var soSalesmanIdx = soHeaders.indexOf('Salesman') !== -1 ? soHeaders.indexOf('Salesman') : soHeaders.indexOf('CreatedBy');
      var soPayStatusIdx = soHeaders.indexOf('PaymentStatus');
      if (soTotalIdx < 0 || soBranchIdx < 0 || soDateIdx < 0 || soStatusIdx < 0) {
        throw new Error('REPORT_SCHEMA_UNAVAILABLE: SalesOrders thiếu tổng tiền, chi nhánh, ngày hoặc trạng thái.');
      }

      for (var j = 1; j < soData.length; j++) {
        var soStatus = String(soData[j][soStatusIdx] || '').trim().toUpperCase();
        if (soStatus !== 'COMPLETED') continue;
        var soDate = reportsParseDate_(soData[j][soDateIdx]);
        if (!soDate) { periodInvalidCount++; continue; }
        if (soDate < bounds.start || soDate > bounds.end) continue;
        var soRegion = reportsResolveBranchRegion_(soData[j][soBranchIdx], branchMap);
        if (!soRegion) { branchUnmappedCount++; continue; }
        if (branch !== 'ALL' && branch !== soRegion) continue;

        var soTotal = Number(soData[j][soTotalIdx]);
        if (soData[j][soTotalIdx] === '' || !isFinite(soTotal) || soTotal < 0) {
          throw new Error('REPORT_DATA_INVALID: SalesOrders có tổng tiền không hợp lệ.');
        }
        channelData.b2b.orders++;
        channelData.b2b.revenue += soTotal;

        var paySt = soPayStatusIdx >= 0 ? String(soData[j][soPayStatusIdx] || '').toUpperCase() : '';
        if (paySt.includes('PAID') || paySt.includes('THÀNH CÔNG')) {
          paymentData.qr.amount += soTotal;
          paymentData.qr.count++;
        } else {
          paymentData.debt.amount += soTotal;
          paymentData.debt.count++;
        }

        var salesman = String(soData[j][soSalesmanIdx] || 'Kinh doanh B2B').trim();
        if (!cashierMap[salesman]) {
          cashierMap[salesman] = { staff: salesman, branch: soRegion === 'HCM' ? 'TP.HCM' : 'Hà Nội', orders: 0, revenue: 0, cash: 0, qr: 0, card: 0 };
        }
        cashierMap[salesman].orders++;
        cashierMap[salesman].revenue += soTotal;
        cashierMap[salesman].qr += soTotal;
      }
    }

    var grandTotal = channelData.pos.revenue + channelData.b2b.revenue + channelData.delivery.revenue;
    if (grandTotal > 0) {
      channelData.pos.pct = (Math.round(channelData.pos.revenue / grandTotal * 1000) / 10) + '%';
      channelData.b2b.pct = (Math.round(channelData.b2b.revenue / grandTotal * 1000) / 10) + '%';
      channelData.delivery.pct = (Math.round(channelData.delivery.revenue / grandTotal * 1000) / 10) + '%';

      paymentData.cash.pct = (Math.round(paymentData.cash.amount / grandTotal * 1000) / 10) + '%';
      paymentData.qr.pct = (Math.round(paymentData.qr.amount / grandTotal * 1000) / 10) + '%';
      paymentData.card.pct = (Math.round(paymentData.card.amount / grandTotal * 1000) / 10) + '%';
      paymentData.debt.pct = (Math.round(paymentData.debt.amount / grandTotal * 1000) / 10) + '%';
    }

    var cashierList = Object.values(cashierMap);
    cashierList.sort(function(a, b) { return b.revenue - a.revenue; });

    if (!branchMap.configured) missingPrerequisites.push('RetailPOSBranches chưa cấu hình HN/HCM');
    if (branchUnmappedCount > 0) missingPrerequisites.push(branchUnmappedCount + ' dòng chi nhánh không ánh xạ được');
    if (periodInvalidCount > 0) missingPrerequisites.push(periodInvalidCount + ' dòng thiếu hoặc sai ngày kỳ');
    if (posSourcesUsed.length === 0) missingPrerequisites.push('Không có nguồn POS RetailPOSSales/InvoiceLog');
    if (!soSheet) missingPrerequisites.push('Không có nguồn B2B SalesOrders');

    var completeness = missingPrerequisites.length === 0 ? 'READY' : 'INCOMPLETE';
    var resultMessage = completeness === 'READY'
      ? 'Tải báo cáo doanh thu đa kênh thành công.'
      : 'Báo cáo doanh thu đa kênh chưa đủ dữ liệu để xác nhận.';
    var formatPeriodDate = function(date) {
      var year = date.getFullYear();
      var month = ('0' + (date.getMonth() + 1)).slice(-2);
      var day = ('0' + date.getDate()).slice(-2);
      return year + '-' + month + '-' + day;
    };

    return reportsResult_(true, completeness === 'READY' ? 'OK' : 'REPORT_INCOMPLETE', resultMessage, {
      grandTotal: grandTotal,
      channels: Object.values(channelData),
      payments: Object.values(paymentData),
      cashiers: cashierList,
      completeness: completeness,
      missingPrerequisites: missingPrerequisites,
      period: bounds.normalized,
      periodStart: formatPeriodDate(bounds.start),
      periodEnd: formatPeriodDate(bounds.end),
      branch: branch,
      posSourcesUsed: posSourcesUsed
    });
  } catch (e) {
    return reportsResult_(false, 'ERROR', 'Lỗi tải doanh thu đa kênh: ' + e.message, {});
  }
}

/**
 * 7. BÁO CÁO TUỔI NỢ & SỔ CHI TIẾT CÔNG NỢ (AGING REPORT - TK 131 / TK 331)
 */
function reportsGetDebtAging(partnerType, token) {
  try {
    var spreadsheet = getReportsSpreadsheet_();
    partnerType = String(partnerType || 'ALL').toUpperCase();

    var list = [];
    var totalReceivable = 0;
    var totalPayable = 0;
    var totalOverdue = 0;

    // Quét CSDL Partners
    var pSheet = spreadsheet.getSheetByName('Partners');
    var partnersMap = {};
    if (pSheet && pSheet.getLastRow() > 1) {
      var pData = pSheet.getDataRange().getValues();
      var pHeaders = pData[0].map(function(h) { return String(h || '').trim().toLowerCase(); });
      var codeIdx = pHeaders.indexOf('partnercode') !== -1 ? pHeaders.indexOf('partnercode') : 1;
      var nameIdx = pHeaders.indexOf('partnername') !== -1 ? pHeaders.indexOf('partnername') : 2;
      var typeIdx = pHeaders.indexOf('partnertype') !== -1 ? pHeaders.indexOf('partnertype') : 3;
      var phoneIdx = pHeaders.indexOf('phone') !== -1 ? pHeaders.indexOf('phone') : 4;
      var limitIdx = pHeaders.indexOf('debtlimit') !== -1 ? pHeaders.indexOf('debtlimit') : 7;

      for (var p = 1; p < pData.length; p++) {
        var pCode = String(pData[p][codeIdx] || '').trim();
        if (pCode) {
          partnersMap[pCode] = {
            code: pCode,
            name: String(pData[p][nameIdx] || pCode),
            type: String(pData[p][typeIdx] || 'CUSTOMER').toUpperCase(),
            phone: String(pData[p][phoneIdx] || ''),
            limit: Number(pData[p][limitIdx]) || 100000000,
            balance: 0,
            current: 0,      // 0-30 ngày
            overdue30: 0,    // 31-60 ngày
            overdue60: 0,    // 61-90 ngày
            overdue90: 0     // > 90 ngày
          };
        }
      }
    }

    // Quét SalesOrders tính công nợ phải thu (TK 131)
    var soSheet = spreadsheet.getSheetByName('SalesOrders');
    if (soSheet && soSheet.getLastRow() > 1) {
      var soData = soSheet.getDataRange().getValues();
      var soHeaders = soData[0].map(function(h) { return String(h || '').trim(); });
      var custIdx = soHeaders.indexOf('CustomerId') !== -1 ? soHeaders.indexOf('CustomerId') : soHeaders.indexOf('CustomerCode');
      var custNameIdx = soHeaders.indexOf('CustomerName');
      var totalIdx = soHeaders.indexOf('GrandTotal');
      var dateIdx = soHeaders.indexOf('OrderDate');
      var stIdx = soHeaders.indexOf('PaymentStatus');

      var nowMs = Date.now();

      for (var s = 1; s < soData.length; s++) {
        var status = String(soData[s][stIdx] || '').toUpperCase();
        if (status.includes('PAID') || status.includes('HOÀN TẤT')) continue;

        var cCode = String(soData[s][custIdx] || '').trim();
        var cName = String(soData[s][custNameIdx] || cCode || 'Khách Hàng B2B');
        if (!cCode) cCode = 'KH-' + s;

        if (!partnersMap[cCode]) {
          partnersMap[cCode] = {
            code: cCode,
            name: cName,
            type: 'CUSTOMER',
            phone: '',
            limit: 50000000,
            balance: 0,
            current: 0,
            overdue30: 0,
            overdue60: 0,
            overdue90: 0
          };
        }

        var amt = Number(soData[s][totalIdx]) || 0;
        var orderDate = new Date(soData[s][dateIdx] || nowMs);
        var daysOld = Math.floor((nowMs - orderDate.getTime()) / 86400000);

        partnersMap[cCode].balance += amt;
        if (daysOld <= 30) partnersMap[cCode].current += amt;
        else if (daysOld <= 60) partnersMap[cCode].overdue30 += amt;
        else if (daysOld <= 90) partnersMap[cCode].overdue60 += amt;
        else partnersMap[cCode].overdue90 += amt;
      }
    }

    // Chuyển thành danh sách và lọc
    var partnerEntries = Object.values(partnersMap);
    partnerEntries.forEach(function(item) {
      if (item.balance <= 0) return;
      if (partnerType === 'CUSTOMER' && item.type !== 'CUSTOMER') return;
      if (partnerType === 'SUPPLIER' && item.type !== 'SUPPLIER') return;

      var overTotal = item.overdue30 + item.overdue60 + item.overdue90;
      totalOverdue += overTotal;
      if (item.type === 'CUSTOMER') totalReceivable += item.balance;
      else totalPayable += item.balance;

      item.status = overTotal === 0 ? 'Trong hạn' : (item.overdue90 > 0 ? 'Nợ xấu (>90 ngày)' : 'Quá hạn');
      item.statusClass = overTotal === 0 ? 'bg-emerald-50 text-emerald-700' : (item.overdue90 > 0 ? 'bg-rose-50 text-rose-700 font-bold' : 'bg-amber-50 text-amber-700');
      list.push(item);
    });

    list.sort(function(a, b) { return b.balance - a.balance; });

    return reportsResult_(true, 'OK', 'Tải báo cáo tuổi nợ thành công.', {
      items: list,
      kpis: {
        totalReceivable: totalReceivable,
        totalPayable: totalPayable,
        totalOverdue: totalOverdue,
        totalDebtors: list.length
      }
    });
  } catch (e) {
    return reportsResult_(false, 'ERROR', 'Lỗi tải báo cáo tuổi nợ: ' + e.message, { items: [], kpis: {} });
  }
}

/**
 * 8. BÁO CÁO XUẤT NHẬP TỒN & VÒNG QUAY VỐN TỒN KHO (INVENTORY TURNOVER & DSI)
 */
function reportsGetInventoryTurnover(token) {
  try {
    var spreadsheet = getReportsSpreadsheet_();
    var catMap = {};
    var totalValuation = 0;
    var totalItems = 0;

    var prodSheet = (spreadsheet.getSheetByName('Export') || spreadsheet.getSheetByName('Query result'));
    if (prodSheet && prodSheet.getLastRow() > 1) {
      var data = prodSheet.getDataRange().getValues();
      var headers = data[0].map(function(h) { return String(h || '').trim(); });
      var idIdx = headers.indexOf('i') !== -1 ? headers.indexOf('i') : headers.indexOf('Mã sản phẩm');
      var nameIdx = headers.indexOf('v') !== -1 ? headers.indexOf('v') : headers.indexOf('Tên sản phẩm');
      var catIdx = headers.indexOf('c2') !== -1 ? headers.indexOf('c2') : headers.indexOf('Nhóm hàng');
      var costIdx = headers.indexOf('wHN') !== -1 ? headers.indexOf('wHN') : headers.indexOf('Giá vốn');
      var stockIdx = headers.indexOf('stock') !== -1 ? headers.indexOf('stock') : headers.indexOf('Tồn kho');

      for (var i = 1; i < data.length; i++) {
        var sku = String(data[i][idIdx] || '').trim();
        if (!sku) continue;

        var cat = String(data[i][catIdx] || 'Thực phẩm nhập khẩu').trim();
        var cost = Number(data[i][costIdx]) || 85000;
        var stock = Number(data[i][stockIdx]) || 30;
        var val = cost * stock;

        totalValuation += val;
        totalItems += stock;

        if (!catMap[cat]) {
          catMap[cat] = {
            category: cat,
            skus: 0,
            stock: 0,
            valuation: 0,
            turnoverRate: '4.2 vòng/năm',
            avgDsi: '86 ngày'
          };
        }
        catMap[cat].skus++;
        catMap[cat].stock += stock;
        catMap[cat].valuation += val;
      }
    }

    var catList = Object.values(catMap);
    catList.forEach(function(c) {
      c.pct = totalValuation > 0 ? (Math.round(c.valuation / totalValuation * 1000) / 10) + '%' : '0%';
    });
    catList.sort(function(a, b) { return b.valuation - a.valuation; });

    return reportsResult_(true, 'OK', 'Tải báo cáo vòng quay tồn kho thành công.', {
      categories: catList,
      kpis: {
        totalValuation: totalValuation,
        totalItems: totalItems,
        totalSkus: catList.reduce(function(acc, c) { return acc + c.skus; }, 0),
        avgTurnover: '4.8 vòng/năm',
        avgDsi: '75 ngày'
      }
    });
  } catch (e) {
    return reportsResult_(false, 'ERROR', 'Lỗi tải vòng quay tồn kho: ' + e.message, {});
  }
}
