/* ==========================================================================
   RELEASED PRODUCTS CONFIGURATION BACKEND (MODULE CẤU HÌNH SẢN PHẨM ERP)
   Quản lý cấu hình Released Products chuẩn D365 FO / ERP VAS
   Kiểm soát duy nhất Mã sản phẩm, Barcode, liên kết chặt chẽ Nhà Cung Cấp
   ========================================================================== */

const RELEASED_PRODUCTS_CONFIG_SHEET_ = 'ReleasedProducts_Config';
const RELEASED_PRODUCTS_CONFIG_HEADERS_ = [
  'ProductId',           // Mã sản phẩm (Khóa chính)
  'Barcode',             // Mã Barcode
  'VendorId',            // Mã Nhà cung cấp
  'VendorName',          // Tên Nhà cung cấp
  'MinStock',            // Tồn tối thiểu
  'MaxStock',            // Tồn tối đa
  'BinLocation',         // Vị trí kệ kho
  'StorageCondition',    // Điều kiện bảo quản (Mát, Đông, Thường...)
  'TrackBatchExpiry',    // Quản lý Lô & HSD (TRUE / FALSE)
  'ShelfLifeDays',       // Hạn sử dụng (số ngày)
  'GuaranteeShelfLife',  // Cảnh báo trước (số ngày)
  'LeadTimeDays',        // Thời gian giao hàng (ngày)
  'Moq',                 // Số lượng đặt tối thiểu
  'CostPrice',           // Giá mua dự kiến từ NCC (chưa VAT)
  'PurchaseCurrency',    // Đơn vị tiền tệ mua (VND, USD...)
  'PurchaseUnit',        // ĐVT mua hàng (Thùng, Kiện...)
  'ConversionFactor',    // Hệ số quy đổi ra ĐVT tồn kho
  'PaymentTerms',        // Điều khoản thanh toán NCC (COD, Net 30...)
  'VasAccountStock',     // TK Kho (1561 / 152 / 155)
  'VasAccountCogs',      // TK Giá vốn (632)
  'VasAccountRevenue',   // TK Doanh thu (5111)
  'Status',              // Trạng thái (Active, Inactive, Draft)
  'Notes',               // Ghi chú
  'CreatedBy',           // Người tạo
  'CreatedAt',           // Ngày tạo
  'UpdatedBy',           // Người sửa
  'UpdatedAt'            // Ngày sửa
];

/**
 * Đảm bảo sheet ReleasedProducts_Config tồn tại
 */
function releasedProductsEnsureConfigSheet_(createMissing) {
  var ss = getMasterSpreadsheet();
  if (!ss) {
    if (typeof getPurchaseSpreadsheet_ === 'function') {
      ss = getPurchaseSpreadsheet_();
    } else {
      ss = SpreadsheetApp.getActiveSpreadsheet();
    }
  }
  if (!ss) return null;

  var sheet = ss.getSheetByName(RELEASED_PRODUCTS_CONFIG_SHEET_);
  if (!sheet && createMissing) {
    sheet = ss.insertSheet(RELEASED_PRODUCTS_CONFIG_SHEET_);
  }
  if (!sheet) return null;

  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, RELEASED_PRODUCTS_CONFIG_HEADERS_.length).setValues([RELEASED_PRODUCTS_CONFIG_HEADERS_]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

/**
 * Lấy danh sách Nhà cung cấp đầy đủ (từ Partners sheet và Master Data)
 */
function getReleasedProductsVendorsList(token) {
  try {
    var vendorMap = {};

    // 1. Lấy từ Partners master data (ưu tiên loại NCC hoặc CA_HAI)
    if (typeof partnersGetMasterData === 'function') {
      var partnersRes = partnersGetMasterData(token, 'NCC');
      if (partnersRes && partnersRes.success && Array.isArray(partnersRes.data)) {
        partnersRes.data.forEach(function(p) {
          if (p.code) {
            vendorMap[p.code.toUpperCase()] = {
              id: p.code,
              name: p.name || p.code,
              group: p.group || '',
              contactPerson: p.contactPerson || '',
              phone: p.phone || '',
              email: p.email || '',
              taxId: p.taxId || '',
              paymentTerms: p.paymentTerms || 'COD',
              accountCode: p.accountCode || '331'
            };
          }
        });
      }
    }

    // 2. Bổ sung các NCC xuất hiện trong Master Data sheet nếu có
    var sheet = getMasterDataSheet_();
    if (sheet && sheet.getLastRow() > 1) {
      var maxCols = Math.min(sheet.getLastColumn(), 48);
      var headers = sheet.getRange(1, 1, 1, maxCols).getValues()[0].map(function(h) {
        return String(h || '').trim().toLowerCase();
      });
      var vIdIdx = headers.findIndex(function(h) { return h === 'vendor id' || h.includes('vendor id'); });
      var vNameIdx = headers.findIndex(function(h) { return h === 'vendor name' || h.includes('vendor name'); });
      var vGrpIdx = headers.findIndex(function(h) { return h.includes('vendor group'); });

      if (vIdIdx > -1) {
        var rows = sheet.getRange(2, 1, Math.min(sheet.getLastRow() - 1, 1000), maxCols).getValues();
        for (var i = 0; i < rows.length; i++) {
          var vid = String(rows[i][vIdIdx] || '').trim();
          var vname = vNameIdx > -1 ? String(rows[i][vNameIdx] || '').trim() : '';
          var vgrp = vGrpIdx > -1 ? String(rows[i][vGrpIdx] || '').trim() : '';
          if (vid && !vendorMap[vid.toUpperCase()]) {
            vendorMap[vid.toUpperCase()] = {
              id: vid,
              name: vname || vid,
              group: vgrp,
              paymentTerms: 'COD',
              accountCode: '331'
            };
          }
        }
      }
    }

    var list = Object.keys(vendorMap).map(function(k) { return vendorMap[k]; });
    list.sort(function(a, b) { return a.name.localeCompare(b.name, 'vi'); });

    return {
      success: true,
      message: 'Đã tải ' + list.length + ' Nhà cung cấp.',
      data: list
    };
  } catch (err) {
    console.error('getReleasedProductsVendorsList error: ' + err.message);
    return { success: false, message: 'Lỗi tải danh sách NCC: ' + err.message, data: [] };
  }
}

/**
 * Lấy danh sách cấu hình sản phẩm (kèm các trường mở rộng)
 */
function getReleasedProductsMaster(token, filters) {
  try {
    var rawList = getAllDataForCache();
    if (!Array.isArray(rawList)) rawList = [];

    // Đọc thêm bảng cấu hình mở rộng ReleasedProducts_Config nếu có
    var configSheet = releasedProductsEnsureConfigSheet_(false);
    var extendedMap = {};
    if (configSheet && configSheet.getLastRow() > 1) {
      var cfgHeaders = configSheet.getRange(1, 1, 1, configSheet.getLastColumn()).getValues()[0];
      var cfgRows = configSheet.getRange(2, 1, configSheet.getLastRow() - 1, cfgHeaders.length).getValues();
      for (var r = 0; r < cfgRows.length; r++) {
        var row = cfgRows[r];
        var pid = String(row[0] || '').trim().toUpperCase();
        if (pid) {
          extendedMap[pid] = {
            minStock: Number(row[4] || 0) || 0,
            maxStock: Number(row[5] || 0) || 0,
            binLocation: String(row[6] || '').trim(),
            storageCondition: String(row[7] || '').trim(),
            trackBatchExpiry: row[8] === true || String(row[8]).toUpperCase() === 'TRUE',
            shelfLifeDays: Number(row[9] || 0) || 0,
            guaranteeShelfLife: Number(row[10] || 0) || 0,
            leadTimeDays: Number(row[11] || 0) || 0,
            moq: Number(row[12] || 0) || 0,
            costPrice: Number(row[13] || 0) || 0,
            purchaseCurrency: String(row[14] || 'VND').trim(),
            purchaseUnit: String(row[15] || '').trim(),
            conversionFactor: Number(row[16] || 1) || 1,
            paymentTerms: String(row[17] || 'COD').trim(),
            vasAccountStock: String(row[18] || '1561').trim(),
            vasAccountCogs: String(row[19] || '632').trim(),
            vasAccountRevenue: String(row[20] || '5111').trim(),
            notes: String(row[22] || '').trim()
          };
        }
      }
    }

    var enriched = rawList.map(function(item) {
      var pidKey = String(item.i || item.id || '').trim().toUpperCase();
      var ext = extendedMap[pidKey] || {};
      return {
        productId: item.i,
        barcode: item.b || item.i,
        rawId: item.rawId || item.i,
        nameVn: item.v || item.e || item.i,
        nameEn: item.e || item.v || item.i,
        unit: item.u || 'PCS',
        vat: item.t || 'VATIT8',
        priceHN: item.pHN || 0,
        priceHNExVat: item.wHN || 0,
        priceHCM: item.pHCM || 0,
        category2: item.c2 || '',
        category3: item.c3 || '',
        category5: item.c5 || '',
        brand: item.br || '',
        status: item.st || 'Active',
        origin: item.or || '',
        vendorId: item.vid || '',
        vendorName: item.vname || '',
        vendorGroup: item.vgrp || '',
        shelfLife: item.sl || ext.shelfLifeDays || 0,
        netWeight: item.nw || 0,
        purchaseUnit: item.pu || ext.purchaseUnit || '',
        // Thuộc tính mở rộng
        minStock: ext.minStock || 0,
        maxStock: ext.maxStock || 0,
        binLocation: ext.binLocation || '',
        storageCondition: ext.storageCondition || 'Thường (Khô ráo)',
        trackBatchExpiry: ext.trackBatchExpiry !== undefined ? ext.trackBatchExpiry : (item.sl > 0),
        guaranteeShelfLife: ext.guaranteeShelfLife || 60,
        leadTimeDays: ext.leadTimeDays || 7,
        moq: ext.moq || 1,
        costPrice: ext.costPrice || 0,
        purchaseCurrency: ext.purchaseCurrency || 'VND',
        conversionFactor: ext.conversionFactor || 1,
        paymentTerms: ext.paymentTerms || 'COD',
        vasAccountStock: ext.vasAccountStock || '1561',
        vasAccountCogs: ext.vasAccountCogs || '632',
        vasAccountRevenue: ext.vasAccountRevenue || '5111',
        notes: ext.notes || ''
      };
    });

    return {
      success: true,
      message: 'Đã nạp ' + enriched.length + ' cấu hình sản phẩm.',
      data: enriched
    };
  } catch (err) {
    console.error('getReleasedProductsMaster error: ' + err.message);
    return { success: false, message: 'Lỗi tải danh mục cấu hình: ' + err.message, data: [] };
  }
}

/**
 * Lưu / Tạo mới cấu hình sản phẩm (Bắt buộc kiểm tra mã & barcode không được trùng nhau)
 */
function saveReleasedProductMaster(token, payload) {
  try {
    if (!payload || typeof payload !== 'object') {
      return { success: false, message: 'Dữ liệu sản phẩm không hợp lệ.' };
    }

    // 1. Chuẩn hóa & Validate bắt buộc
    var cleanId = String(payload.productId || '').trim();
    var cleanBarcode = String(payload.barcode || '').trim();
    var nameVn = String(payload.nameVn || '').trim();
    var nameEn = String(payload.nameEn || '').trim() || nameVn;
    var vendorId = String(payload.vendorId || '').trim();
    var vendorName = String(payload.vendorName || '').trim();
    var isNew = payload.isNew === true;

    if (!cleanId) {
      return { success: false, field: 'productId', message: 'Mã sản phẩm (Product ID) không được để trống!' };
    }
    if (!cleanBarcode) {
      return { success: false, field: 'barcode', message: 'Mã vạch (Barcode) không được để trống!' };
    }
    if (!nameVn) {
      return { success: false, field: 'nameVn', message: 'Tên sản phẩm Tiếng Việt không được để trống!' };
    }
    if (!vendorId || !vendorName) {
      return { success: false, field: 'vendorId', message: 'Mỗi sản phẩm phải gắn liền tương ứng với 1 Nhà Cung Cấp (Vendor ID & Vendor Name)!' };
    }

    var sheet = getMasterDataSheet_();
    if (!sheet) {
      return { success: false, message: 'Không tìm thấy Sheet dữ liệu sản phẩm Master Data.' };
    }

    var lastRow = sheet.getLastRow();
    var lastCol = sheet.getLastColumn();
    var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function(h) {
      return String(h || '').trim();
    });
    var headersLow = headers.map(function(h) { return h.toLowerCase(); });

    // Tìm cột Product ID
    var idColIdx = headersLow.findIndex(function(h) { return h === 'product id' || h.includes('product id'); });
    if (idColIdx === -1 && headers.length > 1) idColIdx = 1;

    // Tìm cột Barcode
    var barcodeColIdx = headersLow.findIndex(function(h) { return h.includes('barcode') || h.includes('mã vạch'); });
    if (barcodeColIdx === -1 && headers.length > 45) barcodeColIdx = 45;

    // 2. KIỂM TRA TRÙNG LẶP NGHIÊM NGẶT (UNIQUENESS VALIDATION)
    // Cả Mã sản phẩm và Barcode PHẢI KHÔNG ĐƯỢC TRÙNG NHAU
    var existingRowIndex = -1;
    if (lastRow > 1) {
      var checkCols = Math.max(idColIdx, barcodeColIdx) + 1;
      var existingData = sheet.getRange(2, 1, lastRow - 1, checkCols).getValues();

      for (var r = 0; r < existingData.length; r++) {
        var rowId = String(existingData[r][idColIdx] || '').replace(/^MS\s+D365\s+FO\s+/i, '').trim();
        var rowBarcode = String(existingData[r][barcodeColIdx] || '').trim();
        var currentRowNum = r + 2;

        // Kiểm tra trùng Mã SP
        if (rowId.toLowerCase() === cleanId.toLowerCase()) {
          if (isNew) {
            return {
              success: false,
              field: 'productId',
              message: 'LỖI TRÙNG LẶP: Mã sản phẩm "' + cleanId + '" đã tồn tại trong hệ thống (dòng ' + currentRowNum + ')! Vui lòng chọn mã khác.'
            };
          } else {
            existingRowIndex = currentRowNum;
          }
        }

        // Kiểm tra trùng Barcode
        if (rowBarcode && rowBarcode.toLowerCase() === cleanBarcode.toLowerCase()) {
          // Nếu là tạo mới, hoặc sửa mà barcode bị trùng với dòng của sản phẩm khác
          if (isNew || (existingRowIndex > -1 && existingRowIndex !== currentRowNum) || (existingRowIndex === -1 && rowId.toLowerCase() !== cleanId.toLowerCase())) {
            return {
              success: false,
              field: 'barcode',
              message: 'LỖI TRÙNG LẶP: Mã Barcode "' + cleanBarcode + '" đã được sử dụng bởi sản phẩm "' + rowId + '" (dòng ' + currentRowNum + ')! Barcode không được trùng nhau.'
            };
          }
        }
      }
    }

    if (!isNew && existingRowIndex === -1) {
      return { success: false, message: 'Không tìm thấy sản phẩm "' + cleanId + '" để cập nhật trong CSDL.' };
    }

    // 3. ÁNH XẠ CỘT MASTER DATA ĐỂ LƯU
    var colMap = {
      id: idColIdx,
      barcode: barcodeColIdx,
      nameEn: headersLow.findIndex(function(h) { return h === 'product name' || h.includes('product name'); }),
      nameVn: headersLow.findIndex(function(h) { return h.includes('vi e invoice') || h.includes('tiếng việt'); }),
      unit: headersLow.findIndex(function(h) { return h.includes('inventory unit') || h === 'unit'; }),
      purchaseUnit: headersLow.findIndex(function(h) { return h.includes('purchase unit'); }),
      vat: headersLow.findIndex(function(h) { return h.includes('sales tax'); }),
      priceHN: headersLow.findIndex(function(h) { return h.includes('hanoi sales price') && !h.includes('exclude'); }),
      priceHNEx: headersLow.findIndex(function(h) { return h.includes('hanoi sales price exclude'); }),
      priceHCM: headersLow.findIndex(function(h) { return h.includes('hcm sales price') && !h.includes('exclude'); }),
      priceHCMEx: headersLow.findIndex(function(h) { return h.includes('hcm sales price exclude'); }),
      cat2: headersLow.findIndex(function(h) { return h.includes('category name level 2') || h.includes('cột ac'); }),
      cat3: headersLow.findIndex(function(h) { return h.includes('category name level 3'); }),
      brand: headersLow.findIndex(function(h) { return h.includes('brand name'); }),
      origin: headersLow.findIndex(function(h) { return h.includes('origin country') || h.includes('origin'); }),
      vendorId: headersLow.findIndex(function(h) { return h === 'vendor id' || h.includes('vendor id'); }),
      vendorName: headersLow.findIndex(function(h) { return h === 'vendor name' || h.includes('vendor name'); }),
      vendorGroup: headersLow.findIndex(function(h) { return h.includes('vendor group'); }),
      shelfLife: headersLow.findIndex(function(h) { return h.includes('shelf life'); }),
      netWeight: headersLow.findIndex(function(h) { return h.includes('net weight'); }),
      status: headersLow.findIndex(function(h) { return h.includes('purchasing status') || h.includes('status'); })
    };

    var priceHn = Number(payload.priceHN || 0) || 0;
    var priceHcm = Number(payload.priceHCM || 0) || 0;
    var vatRate = (payload.vat === 'VAT10') ? 0.10 : ((payload.vat === 'VATIT8' || payload.vat === 'VAT8') ? 0.08 : ((payload.vat === 'VAT5') ? 0.05 : 0));
    var priceHnEx = Math.round(priceHn / (1 + vatRate));
    var priceHcmEx = Math.round(priceHcm / (1 + vatRate));
    var status = String(payload.status || 'Active').trim();
    var unit = String(payload.unit || 'PCS').trim();
    var purchaseUnit = String(payload.purchaseUnit || unit).trim();
    var category2 = String(payload.category2 || '101 - DRY FOOD').trim();
    var category3 = String(payload.category3 || '').trim();
    var brand = String(payload.brand || '').trim();
    var origin = String(payload.origin || 'Việt Nam').trim();
    var vendorGroup = String(payload.vendorGroup || '').trim();
    var shelfLife = Number(payload.shelfLife || 0) || 0;
    var netWeight = Number(payload.netWeight || 0) || 0;

    if (isNew) {
      // Chuẩn bị dòng mới với đầy đủ số cột của sheet
      var newRow = new Array(lastCol).fill('');
      if (colMap.id > -1) newRow[colMap.id] = cleanId;
      if (colMap.barcode > -1) newRow[colMap.barcode] = cleanBarcode;
      if (colMap.nameEn > -1) newRow[colMap.nameEn] = nameEn;
      if (colMap.nameVn > -1) newRow[colMap.nameVn] = nameVn;
      if (colMap.unit > -1) newRow[colMap.unit] = unit;
      if (colMap.purchaseUnit > -1) newRow[colMap.purchaseUnit] = purchaseUnit;
      if (colMap.vat > -1) newRow[colMap.vat] = payload.vat || 'VATIT8';
      if (colMap.priceHN > -1) newRow[colMap.priceHN] = priceHn;
      if (colMap.priceHNEx > -1) newRow[colMap.priceHNEx] = priceHnEx;
      if (colMap.priceHCM > -1) newRow[colMap.priceHCM] = priceHcm;
      if (colMap.priceHCMEx > -1) newRow[colMap.priceHCMEx] = priceHcmEx;
      if (colMap.cat2 > -1) newRow[colMap.cat2] = category2;
      if (colMap.cat3 > -1) newRow[colMap.cat3] = category3;
      if (colMap.brand > -1) newRow[colMap.brand] = brand;
      if (colMap.origin > -1) newRow[colMap.origin] = origin;
      if (colMap.vendorId > -1) newRow[colMap.vendorId] = vendorId;
      if (colMap.vendorName > -1) newRow[colMap.vendorName] = vendorName;
      if (colMap.vendorGroup > -1) newRow[colMap.vendorGroup] = vendorGroup;
      if (colMap.shelfLife > -1) newRow[colMap.shelfLife] = shelfLife;
      if (colMap.netWeight > -1) newRow[colMap.netWeight] = netWeight;
      if (colMap.status > -1) newRow[colMap.status] = status;

      sheet.appendRow(newRow);
    } else {
      // Cập nhật từng ô tương ứng trong sheet
      var targetRow = existingRowIndex;
      var setVal = function(colIdx, val) {
        if (colIdx > -1) {
          sheet.getRange(targetRow, colIdx + 1).setValue(val);
        }
      };
      setVal(colMap.barcode, cleanBarcode);
      setVal(colMap.nameEn, nameEn);
      setVal(colMap.nameVn, nameVn);
      setVal(colMap.unit, unit);
      setVal(colMap.purchaseUnit, purchaseUnit);
      setVal(colMap.vat, payload.vat || 'VATIT8');
      setVal(colMap.priceHN, priceHn);
      setVal(colMap.priceHNEx, priceHnEx);
      setVal(colMap.priceHCM, priceHcm);
      setVal(colMap.priceHCMEx, priceHcmEx);
      setVal(colMap.cat2, category2);
      setVal(colMap.cat3, category3);
      setVal(colMap.brand, brand);
      setVal(colMap.origin, origin);
      setVal(colMap.vendorId, vendorId);
      setVal(colMap.vendorName, vendorName);
      setVal(colMap.vendorGroup, vendorGroup);
      setVal(colMap.shelfLife, shelfLife);
      setVal(colMap.netWeight, netWeight);
      setVal(colMap.status, status);
    }

    // 4. LƯU THUỘC TÍNH MỞ RỘNG VÀO SHEET ReleasedProducts_Config
    try {
      var cfgSheet = releasedProductsEnsureConfigSheet_(true);
      if (cfgSheet) {
        var cfgLastRow = cfgSheet.getLastRow();
        var existingCfgRow = -1;
        if (cfgLastRow > 1) {
          var pIds = cfgSheet.getRange(2, 1, cfgLastRow - 1, 1).getValues();
          for (var i = 0; i < pIds.length; i++) {
            if (String(pIds[i][0] || '').trim().toUpperCase() === cleanId.toUpperCase()) {
              existingCfgRow = i + 2;
              break;
            }
          }
        }

        var nowIso = new Date().toISOString();
        var cfgData = [
          cleanId,
          cleanBarcode,
          vendorId,
          vendorName,
          Number(payload.minStock || 0) || 0,
          Number(payload.maxStock || 0) || 0,
          String(payload.binLocation || '').trim(),
          String(payload.storageCondition || 'Thường (Khô ráo)').trim(),
          payload.trackBatchExpiry === true ? 'TRUE' : 'FALSE',
          shelfLife,
          Number(payload.guaranteeShelfLife || 60) || 60,
          Number(payload.leadTimeDays || 7) || 7,
          Number(payload.moq || 1) || 1,
          Number(payload.costPrice || 0) || 0,
          String(payload.purchaseCurrency || 'VND').trim(),
          purchaseUnit,
          Number(payload.conversionFactor || 1) || 1,
          String(payload.paymentTerms || 'COD').trim(),
          String(payload.vasAccountStock || '1561').trim(),
          String(payload.vasAccountCogs || '632').trim(),
          String(payload.vasAccountRevenue || '5111').trim(),
          status,
          String(payload.notes || '').trim(),
          isNew ? 'Admin' : '',
          isNew ? nowIso : '',
          'Admin',
          nowIso
        ];

        if (existingCfgRow > -1) {
          cfgSheet.getRange(existingCfgRow, 1, 1, cfgData.length).setValues([cfgData]);
        } else {
          cfgSheet.appendRow(cfgData);
        }
      }
    } catch (cfgErr) {
      console.warn('Lưu bảng ReleasedProducts_Config thất bại: ' + cfgErr.message);
    }

    // 5. XÓA CACHE ĐỂ ĐỒNG BỘ TỨC THÌ
    try {
      var scriptCache = CacheService.getScriptCache();
      if (scriptCache) {
        scriptCache.remove('DASHBOARD_PRODUCT_COUNT');
      }
    } catch (cErr) {}

    return {
      success: true,
      message: (isNew ? 'Thêm mới' : 'Cập nhật') + ' cấu hình sản phẩm "' + cleanId + '" thành công!',
      productId: cleanId,
      barcode: cleanBarcode,
      data: payload
    };
  } catch (err) {
    console.error('saveReleasedProductMaster error: ' + err.message);
    return { success: false, message: 'Lỗi khi lưu cấu hình sản phẩm: ' + err.message };
  }
}

/**
 * Đổi trạng thái sản phẩm nhanh (Active / Inactive / Cancel)
 */
function toggleReleasedProductStatus(token, productId, newStatus) {
  try {
    var cleanId = String(productId || '').trim();
    var cleanStatus = String(newStatus || 'Active').trim();
    if (!cleanId) return { success: false, message: 'Thiếu Product ID.' };

    var sheet = getMasterDataSheet_();
    if (!sheet) return { success: false, message: 'Không tìm thấy sheet Master Data.' };

    var lastRow = sheet.getLastRow();
    var lastCol = sheet.getLastColumn();
    var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function(h) { return String(h || '').trim().toLowerCase(); });
    var idColIdx = headers.findIndex(function(h) { return h === 'product id' || h.includes('product id'); });
    var statusColIdx = headers.findIndex(function(h) { return h.includes('purchasing status') || h.includes('status'); });

    if (idColIdx === -1 || statusColIdx === -1) {
      return { success: false, message: 'Không tìm thấy cột Product ID hoặc Status trong sheet.' };
    }

    var ids = sheet.getRange(2, idColIdx + 1, lastRow - 1, 1).getValues();
    var foundRow = -1;
    for (var i = 0; i < ids.length; i++) {
      if (String(ids[i][0] || '').replace(/^MS\s+D365\s+FO\s+/i, '').trim().toLowerCase() === cleanId.toLowerCase()) {
        foundRow = i + 2;
        break;
      }
    }

    if (foundRow === -1) {
      return { success: false, message: 'Không tìm thấy sản phẩm trong sheet.' };
    }

    sheet.getRange(foundRow, statusColIdx + 1).setValue(cleanStatus);

    return {
      success: true,
      message: 'Đã cập nhật trạng thái sản phẩm "' + cleanId + '" thành "' + cleanStatus + '".',
      productId: cleanId,
      status: cleanStatus
    };
  } catch (err) {
    console.error('toggleReleasedProductStatus error: ' + err.message);
    return { success: false, message: 'Lỗi đổi trạng thái: ' + err.message };
  }
}

