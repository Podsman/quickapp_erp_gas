/* ==========================================================================
   RELEASED PRODUCTS CONFIGURATION BACKEND (MODULE CẤU HÌNH SẢN PHẨM ERP)
   Quản lý cấu hình Released Products chuẩn D365 FO / ERP VAS
   Kiểm soát duy nhất Mã sản phẩm, Barcode, liên kết chặt chẽ Nhà Cung Cấp
   ========================================================================== */

const RELEASED_PRODUCTS_CONFIG_SHEET_ = 'ReleasedProducts_Config';
const RELEASED_PRODUCTS_CATEGORY_SHEET_ = 'ReleasedProducts_Categories';
const RELEASED_PRODUCTS_UNIT_SHEET_ = 'ReleasedProducts_Units';
const RELEASED_PRODUCTS_CATEGORY_HEADERS_ = [
  'CategoryId',
  'CategoryCode',
  'CategoryName',
  'CategoryLevel',
  'ParentCategoryId',
  'ParentCategoryCode',
  'SourceValue',
  'IsActive',
  'AttributesJson',
  'SyncedAt'
];
const RELEASED_PRODUCTS_CATEGORY_LEVELS_ = 8;
const RELEASED_PRODUCTS_UNIT_HEADERS_ = [
  'UnitCode',
  'UnitName',
  'SourceValue',
  'IsActive',
  'AttributesJson',
  'SyncedAt'
];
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
  'UpdatedAt',            // Ngày sửa
  'CategoryLevel1',
  'CategoryLevel2',
  'CategoryLevel3',
  'CategoryLevel4',
  'CategoryLevel5',
  'CategoryLevel6',
  'CategoryLevel7',
  'CategoryLevel8'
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
      ss = getPurchaseSpreadsheet_();
    }
  }
  if (!ss) return null;

  var sheet = ss.getSheetByName(RELEASED_PRODUCTS_CONFIG_SHEET_);
  if (!sheet && createMissing) {
    sheet = ss.insertSheet(RELEASED_PRODUCTS_CONFIG_SHEET_);
  }
  if (!sheet) return null;

  var currentHeaders = sheet.getLastColumn()
    ? sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(function(value) {
        return String(value || '').trim();
      })
    : [];
  var normalizedHeaders = currentHeaders.map(function(value) { return value.toLowerCase(); });
  RELEASED_PRODUCTS_CONFIG_HEADERS_.forEach(function(header) {
    if (normalizedHeaders.indexOf(header.toLowerCase()) === -1) {
      currentHeaders.push(header);
      normalizedHeaders.push(header.toLowerCase());
    }
  });
  if (!sheet.getLastColumn() || currentHeaders.length !== sheet.getLastColumn()) {
    sheet.getRange(1, 1, 1, currentHeaders.length).setValues([currentHeaders]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function releasedProductsCategorySheet_(createMissing) {
  var ss = getMasterSpreadsheet();
  if (!ss) throw new Error('Không truy cập được bảng tính Master Data.');

  var sheet = ss.getSheetByName(RELEASED_PRODUCTS_CATEGORY_SHEET_);
  if (!sheet && createMissing) sheet = ss.insertSheet(RELEASED_PRODUCTS_CATEGORY_SHEET_);
  if (!sheet) return null;

  var lastColumn = sheet.getLastColumn();
  var headers = lastColumn
    ? sheet.getRange(1, 1, 1, lastColumn).getValues()[0].map(function(value) {
        return String(value || '').trim();
      })
    : [];
  var normalized = headers.map(function(value) { return value.toLowerCase(); });
  RELEASED_PRODUCTS_CATEGORY_HEADERS_.forEach(function(header) {
    if (normalized.indexOf(header.toLowerCase()) === -1) {
      headers.push(header);
      normalized.push(header.toLowerCase());
    }
  });

  if (!lastColumn || headers.length !== lastColumn) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
  }
  return { sheet: sheet, headers: headers };
}

function releasedProductsUnitSheet_(createMissing) {
  var ss = getMasterSpreadsheet();
  if (!ss) throw new Error('Không truy cập được bảng tính Master Data.');
  var sheet = ss.getSheetByName(RELEASED_PRODUCTS_UNIT_SHEET_);
  if (!sheet && createMissing) sheet = ss.insertSheet(RELEASED_PRODUCTS_UNIT_SHEET_);
  if (!sheet) return null;

  var lastColumn = sheet.getLastColumn();
  var headers = lastColumn
    ? sheet.getRange(1, 1, 1, lastColumn).getValues()[0].map(function(value) { return String(value || '').trim(); })
    : [];
  var normalized = headers.map(function(value) { return value.toLowerCase(); });
  RELEASED_PRODUCTS_UNIT_HEADERS_.forEach(function(header) {
    if (normalized.indexOf(header.toLowerCase()) === -1) {
      headers.push(header);
      normalized.push(header.toLowerCase());
    }
  });
  if (!lastColumn || headers.length !== lastColumn) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
  }
  return { sheet: sheet, headers: headers };
}

function getReleasedProductPurchaseUnits(token) {
  try {
    var ss = getMasterSpreadsheet();
    var source = ss && (ss.getSheetByName('Export') || ss.getSheetByName('Query result'));
    if (!source) throw new Error('Không tìm thấy sheet Export trong Master Data.');
    var lastColumn = source.getLastColumn();
    if (lastColumn < 1) throw new Error('Sheet Query result không có hàng tiêu đề.');
    var headers = source.getRange(1, 1, 1, lastColumn).getValues()[0].map(function(value) {
      return String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
    });
    var unitColumn = headers.findIndex(function(header) {
      return header === 'purchase unit' || header === 'purchase unit id' ||
        header === 'purch unit' || header === 'đvt mua hàng';
    });
    if (unitColumn < 0) throw new Error('Không tìm thấy cột Purchase Unit trong Query result.');

    var unique = Object.create(null);
    if (source.getLastRow() > 1) {
      source.getRange(2, unitColumn + 1, source.getLastRow() - 1, 1).getValues().forEach(function(row) {
        var value = releasedProductsCategorySourceValue_(row[0]);
        if (!value || unique[value.toUpperCase()]) return;
        var parsed = releasedProductsParseCategory_(value, 1, '', '');
        unique[value.toUpperCase()] = {
          unitCode: parsed.categoryCode,
          unitName: parsed.categoryName,
          sourceValue: value,
          isActive: true
        };
      });
    }

    var units = Object.keys(unique).map(function(key) { return unique[key]; });
    var definition = releasedProductsUnitSheet_(true);
    var sheet = definition.sheet;
    var columns = {};
    definition.headers.forEach(function(header, index) { columns[header.toLowerCase()] = index; });
    var oldRows = sheet.getLastRow() > 1
      ? sheet.getRange(2, 1, sheet.getLastRow() - 1, definition.headers.length).getValues()
      : [];
    var existing = Object.create(null);
    oldRows.forEach(function(row) {
      var value = String(row[columns.sourcevalue] || '').toUpperCase();
      if (value) existing[value] = row;
    });
    var syncedAt = new Date().toISOString();
    var nextRows = units.map(function(unit) {
      var row = existing[unit.sourceValue.toUpperCase()] || new Array(definition.headers.length).fill('');
      row[columns.unitcode] = unit.unitCode;
      row[columns.unitname] = unit.unitName;
      row[columns.sourcevalue] = unit.sourceValue;
      row[columns.isactive] = true;
      row[columns.attributesjson] = String(row[columns.attributesjson] || '{}');
      row[columns.syncedat] = syncedAt;
      return row;
    });
    Object.keys(existing).forEach(function(key) {
      if (unique[key]) return;
      var row = existing[key];
      row[columns.isactive] = false;
      row[columns.syncedat] = syncedAt;
      nextRows.push(row);
    });
    if (sheet.getLastRow() > 1) {
      sheet.getRange(2, 1, sheet.getLastRow() - 1, definition.headers.length).clearContent();
    }
    if (nextRows.length) sheet.getRange(2, 1, nextRows.length, definition.headers.length).setValues(nextRows);
    return {
      success: true,
      message: 'Đã đồng bộ ' + units.length + ' Purchase Unit từ Query result.',
      data: units
    };
  } catch (err) {
    console.error('getReleasedProductPurchaseUnits error: ' + err.message);
    return { success: false, message: 'Lỗi tải Purchase Unit: ' + err.message, data: [] };
  }
}

function releasedProductsCategorySourceValue_(value) {
  var clean = String(value == null ? '' : value).trim();
  if (!clean || /^(?:n\/?a|none|null|undefined)$/i.test(clean)) return '';
  return clean;
}

function releasedProductsParseCategory_(rawValue, level, parentId, parentCode) {
  var value = releasedProductsCategorySourceValue_(rawValue);
  if (!value) return null;

  var match = value.match(/^([A-Za-z0-9._/-]+)\s*[-–—]\s*(.+)$/);
  var code = match ? match[1].trim() : value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  var name = match ? match[2].trim() : value;
  var id = 'L' + level + ':' + (parentId ? parentId + ':' : '') + code.toUpperCase();

  return {
    categoryId: id,
    categoryCode: code,
    categoryName: name,
    categoryLevel: level,
    parentCategoryId: parentId || '',
    parentCategoryCode: parentCode || '',
    sourceValue: value,
    isActive: true
  };
}

function releasedProductsReadCategorySource_() {
  var ss = getMasterSpreadsheet();
  var sheet = ss && (ss.getSheetByName('Export') || ss.getSheetByName('Query result'));
  if (!sheet) throw new Error('Không tìm thấy sheet Export trong Master Data.');

  var lastRow = sheet.getLastRow();
  var lastColumn = sheet.getLastColumn();
  if (lastRow < 1 || lastColumn < 1) throw new Error('Sheet Query result không có dữ liệu danh mục.');

  var headers = sheet.getRange(1, 1, 1, lastColumn).getValues()[0].map(function(value) {
    return String(value || '').trim();
  });
  var normalizeHeader = function(value) {
    return String(value || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .trim()
      .toLowerCase()
      .replace(/[\s_-]+/g, ' ');
  };
  var normalizedHeaders = headers.map(normalizeHeader);
  var mapping = {};
  var mappingSheet = ss.getSheetByName('Config_ColumnMapping');
  if (mappingSheet && mappingSheet.getLastRow() > 0) {
    mappingSheet.getDataRange().getValues().forEach(function(row) {
      if (row[0] && row[1]) mapping[String(row[0]).toLowerCase()] = String(row[1]).trim();
    });
  }
  var resolveCategoryColumn = function(level) {
    var mappedHeader = mapping['cat' + level] || mapping['category' + level] ||
      mapping['categorylevel' + level];
    if (mappedHeader) {
      var mappedIndex = normalizedHeaders.indexOf(normalizeHeader(mappedHeader));
      if (mappedIndex > -1) return mappedIndex;
    }
    return normalizedHeaders.findIndex(function(header) {
      return header.indexOf('category name level ' + level) > -1 ||
        header.indexOf('category level ' + level) > -1 ||
        header.indexOf('name level ' + level) > -1 ||
        header.indexOf('cat level ' + level) > -1 ||
        header === 'category ' + level ||
        header === 'cat ' + level ||
        header === 'danh muc level ' + level ||
        header === 'danh muc ' + level ||
        header.indexOf('subcategory level ' + level) > -1 ||
        header.indexOf('sub category level ' + level) > -1;
    });
  };
  var columns = [];
  for (var level = 1; level <= RELEASED_PRODUCTS_CATEGORY_LEVELS_; level++) {
    var index = resolveCategoryColumn(level);
    if (index < 0) {
      throw new Error('Không tìm thấy cột category cấp ' + level + ' trong Query result hoặc mapping đã lưu.');
    }
    columns.push(index);
  }

  if (lastRow < 2) return [];
  var firstColumn = Math.min.apply(null, columns);
  var lastCategoryColumn = Math.max.apply(null, columns);
  var rows = sheet.getRange(2, firstColumn + 1, lastRow - 1, lastCategoryColumn - firstColumn + 1).getValues();
  var categories = [];
  var seen = Object.create(null);

  rows.forEach(function(row) {
    var parent = null;
    for (var i = 0; i < columns.length; i++) {
      var category = releasedProductsParseCategory_(
        row[columns[i] - firstColumn],
        i + 1,
        parent ? parent.categoryId : '',
        parent ? parent.categoryCode : ''
      );
      if (!category) break;

      if (!seen[category.categoryId]) {
        seen[category.categoryId] = category;
        categories.push(category);
      }
      parent = seen[category.categoryId];
    }
  });

  return categories;
}

function releasedProductsSyncCategoryTable_(categories) {
  var definition = releasedProductsCategorySheet_(true);
  var sheet = definition.sheet;
  var headers = definition.headers;
  var indexByHeader = {};
  headers.forEach(function(header, index) { indexByHeader[header.toLowerCase()] = index; });
  var idIndex = indexByHeader.categoryid;
  var oldRows = sheet.getLastRow() > 1
    ? sheet.getRange(2, 1, sheet.getLastRow() - 1, headers.length).getValues()
    : [];
  var existing = Object.create(null);
  oldRows.forEach(function(row) {
    var id = String(row[idIndex] || '');
    if (id) existing[id] = row;
  });

  var syncedAt = new Date().toISOString();
  var nextRows = categories.map(function(category) {
    var row = existing[category.categoryId] || new Array(headers.length).fill('');
    row[indexByHeader.categoryid] = category.categoryId;
    row[indexByHeader.categorycode] = category.categoryCode;
    row[indexByHeader.categoryname] = category.categoryName;
    row[indexByHeader.categorylevel] = category.categoryLevel;
    row[indexByHeader.parentcategoryid] = category.parentCategoryId;
    row[indexByHeader.parentcategorycode] = category.parentCategoryCode;
    row[indexByHeader.sourcevalue] = category.sourceValue;
    row[indexByHeader.isactive] = true;
    row[indexByHeader.syncedat] = syncedAt;
    row[indexByHeader.attributesjson] = String(row[indexByHeader.attributesjson] || '{}');
    category.attributesJson = row[indexByHeader.attributesjson];
    return row;
  });

  Object.keys(existing).forEach(function(id) {
    if (categories.some(function(category) { return category.categoryId === id; })) return;
    var row = existing[id];
    row[indexByHeader.isactive] = false;
    row[indexByHeader.syncedat] = syncedAt;
    nextRows.push(row);
  });

  if (sheet.getLastRow() > 1) {
    sheet.getRange(2, 1, sheet.getLastRow() - 1, headers.length).clearContent();
  }
  if (nextRows.length) sheet.getRange(2, 1, nextRows.length, headers.length).setValues(nextRows);
  return categories.length;
}

function getReleasedProductCategories(token) {
  try {
    var categories = releasedProductsReadCategorySource_();
    releasedProductsSyncCategoryTable_(categories);
    return {
      success: true,
      message: 'Đã đồng bộ ' + categories.length + ' danh mục từ Query result.',
      data: categories
    };
  } catch (err) {
    console.error('getReleasedProductCategories error: ' + err.message);
    return { success: false, message: 'Lỗi tải danh mục sản phẩm: ' + err.message, data: [] };
  }
}

function releasedProductsValidateCategorySelection_(payload, categoryValues) {
  var ids = payload && Array.isArray(payload.categoryIds) ? payload.categoryIds : [];
  if (!ids.some(function(id) { return !!String(id || '').trim(); })) return null;

  var definition = releasedProductsCategorySheet_(false);
  if (!definition) return 'Chưa có danh mục được đồng bộ từ Query result.';
  var indexes = {};
  definition.headers.forEach(function(header, index) {
    indexes[header.replace(/[\s_-]/g, '').toLowerCase()] = index;
  });
  var rows = definition.sheet.getLastRow() > 1
    ? definition.sheet.getRange(2, 1, definition.sheet.getLastRow() - 1, definition.headers.length).getValues()
    : [];
  var byId = Object.create(null);
  rows.forEach(function(row) {
    byId[String(row[indexes.categoryid] || '')] = row;
  });

  var parentId = '';
  for (var level = 0; level < RELEASED_PRODUCTS_CATEGORY_LEVELS_; level++) {
    var id = String(ids[level] || '').trim();
    if (!id) {
      if (categoryValues[level]) return 'Danh mục cấp ' + (level + 1) + ' bị thiếu nhưng cấp dưới vẫn được chọn.';
      continue;
    }

    var row = byId[id];
    if (!row || row[indexes.isactive] !== true && String(row[indexes.isactive]).toLowerCase() !== 'true') {
      return 'Danh mục cấp ' + (level + 1) + ' không còn hoạt động. Vui lòng tải lại danh mục.';
    }
    if (Number(row[indexes.categorylevel]) !== level + 1 ||
        String(row[indexes.parentcategoryid] || '') !== parentId ||
        String(row[indexes.sourcevalue] || '') !== String(categoryValues[level] || '')) {
      return 'Cây danh mục không hợp lệ tại cấp ' + (level + 1) + '. Vui lòng chọn lại danh mục.';
    }
    parentId = id;
  }
  return null;
}

function releasedProductsValidatePurchaseUnit_(unitValue) {
  var definition = releasedProductsUnitSheet_(false);
  if (!definition) return null;
  var indexes = {};
  definition.headers.forEach(function(header, index) {
    indexes[header.replace(/[\s_-]/g, '').toLowerCase()] = index;
  });
  var rows = definition.sheet.getLastRow() > 1
    ? definition.sheet.getRange(2, 1, definition.sheet.getLastRow() - 1, definition.headers.length).getValues()
    : [];
  var unit = rows.find(function(row) {
    return String(row[indexes.sourcevalue] || '').trim().toUpperCase() === String(unitValue || '').trim().toUpperCase() &&
      (row[indexes.isactive] === true || String(row[indexes.isactive]).toLowerCase() === 'true');
  });
  return unit ? null : 'Purchase Unit không có trong danh mục hoặc đã ngừng sử dụng. Vui lòng chọn lại.';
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
 * Chuẩn hóa trạng thái D365 FO (None = Active, Cancel = Cancel...)
 */
function releasedProductsNormalizeStatus_(raw) {
  if (!raw) return 'Active';
  var s = String(raw).trim().toUpperCase();
  if (s === 'NONE' || s === 'ACTIVE' || s === 'APPROVED' || s === 'ĐANG KINH DOANH' || s === 'HOẠT ĐỘNG' || s === 'NORMAL' || s === 'OK') {
    return 'Active';
  }
  if (s.indexOf('CANCEL') > -1 || s.indexOf('HỦY') > -1) return 'Cancel';
  if (s.indexOf('BLOCK') > -1 || s.indexOf('HOLD') > -1 || s.indexOf('TẠM') > -1) return 'Hold';
  if (s.indexOf('INACTIVE') > -1 || s.indexOf('NGỪNG') > -1) return 'Inactive';
  if (s.indexOf('DRAFT') > -1 || s.indexOf('NHÁP') > -1) return 'Draft';
  return s || 'Active';
}

/**
 * Lấy danh sách cấu hình sản phẩm (kèm các trường mở rộng)
 */
function getReleasedProductsMaster(token, filters) {
  try {
    var rawList = typeof getAllDataForCacheInternal_ === 'function'
      ? getAllDataForCacheInternal_()
      : getAllDataForCache();
    if (!Array.isArray(rawList)) rawList = [];

    // Bỏ qua các dòng rác hoặc banner bộ lọc của Excel/Power BI
    rawList = rawList.filter(function(item) {
      var id = String(item.i || item.id || '').trim();
      var name = String(item.v || item.e || '').trim();
      if (!id && !item.b) return false;
      if (/chưa\s+áp\s+dụng\s+bộ\s+lọc/i.test(id) || /không\s+áp\s+dụng\s+bộ\s+lọc/i.test(id) || /áp\s+dụng\s+bộ\s+lọc/i.test(id)) return false;
      if (/chưa\s+áp\s+dụng\s+bộ\s+lọc/i.test(name) || /không\s+áp\s+dụng\s+bộ\s+lọc/i.test(name) || /áp\s+dụng\s+bộ\s+lọc/i.test(name)) return false;
      if (/^total$/i.test(id) || /^grand\s+total$/i.test(id) || /^tổng\s+cộng$/i.test(id)) return false;
      return true;
    });

    // Đọc thêm bảng cấu hình mở rộng ReleasedProducts_Config nếu có
    var configSheet = releasedProductsEnsureConfigSheet_(false);
    var extendedMap = {};
    if (configSheet && configSheet.getLastRow() > 1) {
      var cfgHeaders = configSheet.getRange(1, 1, 1, configSheet.getLastColumn()).getValues()[0];
      var cfgRows = configSheet.getRange(2, 1, configSheet.getLastRow() - 1, cfgHeaders.length).getValues();
      var cfgIndexes = {};
      cfgHeaders.forEach(function(header, index) {
        cfgIndexes[String(header || '').replace(/[\s_-]/g, '').toLowerCase()] = index;
      });
      var configValue = function(row, key, fallbackIndex) {
        var index = cfgIndexes[key];
        if (index === undefined) index = fallbackIndex;
        return index === undefined || index < 0 ? '' : row[index];
      };
      for (var r = 0; r < cfgRows.length; r++) {
        var row = cfgRows[r];
        var pid = String(configValue(row, 'productid', 0) || '').trim().toUpperCase();
        if (pid) {
          extendedMap[pid] = {
            vendorId: String(configValue(row, 'vendorid', 2) || '').trim(),
            vendorName: String(configValue(row, 'vendorname', 3) || '').trim(),
            minStock: Number(configValue(row, 'minstock', 4) || 0) || 0,
            maxStock: Number(configValue(row, 'maxstock', 5) || 0) || 0,
            binLocation: String(configValue(row, 'binlocation', 6) || '').trim(),
            storageCondition: String(configValue(row, 'storagecondition', 7) || '').trim(),
            trackBatchExpiry: configValue(row, 'trackbatchexpiry', 8) === true ||
              String(configValue(row, 'trackbatchexpiry', 8)).toUpperCase() === 'TRUE',
            shelfLifeDays: Number(configValue(row, 'shelflifedays', 9) || 0) || 0,
            guaranteeShelfLife: Number(configValue(row, 'guaranteeshelflife', 10) || 0) || 0,
            leadTimeDays: Number(configValue(row, 'leadtimedays', 11) || 0) || 0,
            moq: Number(configValue(row, 'moq', 12) || 0) || 0,
            costPrice: Number(configValue(row, 'costprice', 13) || 0) || 0,
            purchaseCurrency: String(configValue(row, 'purchasecurrency', 14) || 'VND').trim(),
            purchaseUnit: String(configValue(row, 'purchaseunit', 15) || '').trim(),
            conversionFactor: Number(configValue(row, 'conversionfactor', 16) || 1) || 1,
            paymentTerms: String(configValue(row, 'paymentterms', 17) || 'COD').trim(),
            vasAccountStock: String(configValue(row, 'vasaccountstock', 18) || '1561').trim(),
            vasAccountCogs: String(configValue(row, 'vasaccountcogs', 19) || '632').trim(),
            vasAccountRevenue: String(configValue(row, 'vasaccountrevenue', 20) || '5111').trim(),
            notes: String(configValue(row, 'notes', 22) || '').trim(),
            categoryLevels: Array.from({ length: RELEASED_PRODUCTS_CATEGORY_LEVELS_ }, function(_, index) {
              var categoryHeader = 'categorylevel' + (index + 1);
              return String(configValue(row, categoryHeader) || '').trim();
            })
          };
        }
      }
    }

    var enriched = rawList.map(function(item) {
      var pidKey = String(item.i || item.id || '').trim().toUpperCase();
      var ext = extendedMap[pidKey] || {};
      var categoryLevels = Array.from({ length: RELEASED_PRODUCTS_CATEGORY_LEVELS_ }, function(_, index) {
        return String(item['c' + (index + 1)] || (ext.categoryLevels && ext.categoryLevels[index]) || '').trim();
      });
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
        category1: categoryLevels[0],
        category2: categoryLevels[1],
        category3: categoryLevels[2],
        category4: categoryLevels[3],
        category5: categoryLevels[4],
        category6: categoryLevels[5],
        category7: categoryLevels[6],
        category8: categoryLevels[7],
        categoryLevels: categoryLevels,
        brand: item.br || '',
        status: releasedProductsNormalizeStatus_(ext.status || item.st),
        origin: item.or || '',
        vendorId: item.vid || ext.vendorId || '',
        vendorName: item.vname || ext.vendorName || '',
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
      priceHN: (function() {
        var idx = headersLow.findIndex(function(h) { return h.includes('zone 1 sales price') && !h.includes('exclude'); });
        return idx > -1 ? idx : headersLow.findIndex(function(h) { return h.includes('hanoi sales price') && !h.includes('exclude'); });
      })(),
      priceHNEx: (function() {
        var idx = headersLow.findIndex(function(h) { return h.includes('zone 1 sales price exclude'); });
        return idx > -1 ? idx : headersLow.findIndex(function(h) { return h.includes('hanoi sales price exclude'); });
      })(),
      priceHCM: (function() {
        var idx = headersLow.findIndex(function(h) { return h.includes('zone 2 sales price') && !h.includes('exclude'); });
        return idx > -1 ? idx : headersLow.findIndex(function(h) { return h.includes('hcm sales price') && !h.includes('exclude'); });
      })(),
      priceHCMEx: (function() {
        var idx = headersLow.findIndex(function(h) { return h.includes('zone 2 sales price exclude'); });
        return idx > -1 ? idx : headersLow.findIndex(function(h) { return h.includes('hcm sales price exclude'); });
      })(),
      categories: Array.from({ length: RELEASED_PRODUCTS_CATEGORY_LEVELS_ }, function(_, index) {
        var target = 'category name level ' + (index + 1);
        return headersLow.findIndex(function(h) {
          return h === target || h.indexOf(target) > -1 ||
            (index === 1 && h.includes('cột ac'));
        });
      }),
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
    var purchaseUnitError = releasedProductsValidatePurchaseUnit_(purchaseUnit);
    if (purchaseUnitError) return { success: false, field: 'purchaseUnit', message: purchaseUnitError };
    var categoryValues = Array.from({ length: RELEASED_PRODUCTS_CATEGORY_LEVELS_ }, function(_, index) {
      var supplied = Array.isArray(payload.categoryLevels) ? payload.categoryLevels[index] : payload['category' + (index + 1)];
      if (supplied === undefined || supplied === null || supplied === '') {
        supplied = payload['category' + (index + 1)];
      }
      return String(supplied || '').trim();
    });
    var categoryError = releasedProductsValidateCategorySelection_(payload, categoryValues);
    if (categoryError) return { success: false, field: 'category2', message: categoryError };
    var category2 = categoryValues[1];
    var category3 = categoryValues[2];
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
      colMap.categories.forEach(function(column, index) {
        if (column > -1) newRow[column] = categoryValues[index];
      });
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
      colMap.categories.forEach(function(column, index) {
        setVal(column, categoryValues[index]);
      });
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
        var cfgHeaders = cfgSheet.getRange(1, 1, 1, cfgSheet.getLastColumn()).getValues()[0].map(function(value) {
          return String(value || '').trim();
        });
        var cfgHeaderIndexes = {};
        cfgHeaders.forEach(function(header, index) {
          cfgHeaderIndexes[header.replace(/[\s_-]/g, '').toLowerCase()] = index;
        });
        var productIdColumn = cfgHeaderIndexes.productid;
        var existingCfgRow = -1;
        if (cfgLastRow > 1) {
          var pIds = cfgSheet.getRange(2, productIdColumn + 1, cfgLastRow - 1, 1).getValues();
          for (var i = 0; i < pIds.length; i++) {
            if (String(pIds[i][0] || '').trim().toUpperCase() === cleanId.toUpperCase()) {
              existingCfgRow = i + 2;
              break;
            }
          }
        }

        var nowIso = new Date().toISOString();
        var cfgData = existingCfgRow > -1
          ? cfgSheet.getRange(existingCfgRow, 1, 1, cfgHeaders.length).getValues()[0]
          : new Array(cfgHeaders.length).fill('');
        var configValues = {
          productid: cleanId,
          barcode: cleanBarcode,
          vendorid: vendorId,
          vendorname: vendorName,
          minstock: Number(payload.minStock || 0) || 0,
          maxstock: Number(payload.maxStock || 0) || 0,
          binlocation: String(payload.binLocation || '').trim(),
          storagecondition: String(payload.storageCondition || 'Thường (Khô ráo)').trim(),
          trackbatchexpiry: payload.trackBatchExpiry === true ? 'TRUE' : 'FALSE',
          shelflifedays: shelfLife,
          guaranteeshelflife: Number(payload.guaranteeShelfLife || 60) || 60,
          leadtimedays: Number(payload.leadTimeDays || 7) || 7,
          moq: Number(payload.moq || 1) || 1,
          costprice: Number(payload.costPrice || 0) || 0,
          purchasecurrency: String(payload.purchaseCurrency || 'VND').trim(),
          purchaseunit: purchaseUnit,
          conversionfactor: Number(payload.conversionFactor || 1) || 1,
          paymentterms: String(payload.paymentTerms || 'COD').trim(),
          vasaccountstock: String(payload.vasAccountStock || '1561').trim(),
          vasaccountcogs: String(payload.vasAccountCogs || '632').trim(),
          vasaccountrevenue: String(payload.vasAccountRevenue || '5111').trim(),
          status: status,
          notes: String(payload.notes || '').trim(),
          createdby: isNew ? 'Admin' : cfgData[cfgHeaderIndexes.createdby] || '',
          createdat: isNew ? nowIso : cfgData[cfgHeaderIndexes.createdat] || '',
          updatedby: 'Admin',
          updatedat: nowIso
        };
        Object.keys(configValues).forEach(function(key) {
          if (cfgHeaderIndexes[key] !== undefined) cfgData[cfgHeaderIndexes[key]] = configValues[key];
        });
        categoryValues.forEach(function(value, index) {
          var categoryIndex = cfgHeaderIndexes['categorylevel' + (index + 1)];
          if (categoryIndex !== undefined) cfgData[categoryIndex] = value;
        });

        if (existingCfgRow > -1) {
          cfgSheet.getRange(existingCfgRow, 1, 1, cfgHeaders.length).setValues([cfgData]);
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

/* ==========================================================================
   MASTER DATA TEMPLATE (64 CỘT XP FO + 20 CỘT MỞ RỘNG ĐA NGÀNH Annam Gourmet Distribution System)
   Hỗ trợ tải template chuẩn & import hàng loạt Excel/CSV vào Query result
   ========================================================================== */

const MASTER_DATA_TEMPLATE_BASE_HEADERS_ = [
  'Data System Name', 'Product ID', 'Product Name', 'Product Name Price Tag',
  'Product Name Vi E Invoice', 'Product Name Vi Price Tag', 'Product Group ID',
  'Brand ID', 'Brand Name', 'Inventory Unit Id', 'Purchase Currency Id',
  'Purchase Unit Id', 'Purchase Tax Group Id', 'Sales Tax Group Id',
  'Zone 1 Sales Price', 'Zone 1 Sales Price Exclude Vat', 'Zone 1 Sales Currency Id',
  'Zone 1 Sales Price Quantity', 'Zone 1 Sales Unit Id',
  'Zone 2 Sales Price', 'Zone 2 Sales Price Exclude Vat', 'Zone 2 Sales Currency Id',
  'Zone 2 Sales Price Quantity', 'Zone 2 Sales Unit Id',
  'Category ID', 'Product Tracking Dimension Group ID', 'Category Name',
  'Category Name Level 1', 'Category Name Level 2', 'Category Name Level 3',
  'Category Name Level 4', 'Category Name Level 5', 'Category Name Level 6',
  'Category Name Level 7', 'Category Name Level 8', 'Category Name Level 9',
  'Net Weight', 'Vendor ID', 'Vendor Name', 'Vendor Group ID', 'Vendor Group Name',
  'Approved Vendor Check Method', 'Shelf Life', 'Guarantee Shelf Life',
  'Origin Country Region ID', 'Product Barcode', 'Purchasing Status',
  'Upc Supplier', 'UPC Kho Trung Tam', 'Charges Import Tax', 'Local Or Foreign',
  'Is Consignment Product', 'Is Wholesales', 'Regional', 'National',
  'Is On Hold For Purchase Transaction', 'Is On Hold For Sales Transaction',
  'Is On Hold For Inventory', 'Is Scale Product', 'Is Blocked On Pos',
  'AGM Product Type', 'Created Date', 'Harmonized Tariff Schedule Code',
  'Is On Ecommerce'
];

const MASTER_DATA_TEMPLATE_ERP_EXTENSION_HEADERS_ = [
  'Industry Sector', 'Cost Price', 'Purchase Conversion Factor',
  'Min Stock Level', 'Max Stock Level', 'Bin Location',
  'Storage Condition', 'Track Batch Expiry', 'Lead Time Days', 'MOQ',
  'Size / Dimension', 'Color / Variant', 'Serial / IMEI Tracking',
  'Warranty Months', 'Lot / Registration Number', 'BOM / Recipe Code',
  'VAS Account Stock', 'VAS Account COGS', 'VAS Account Revenue', 'Notes'
];

const MASTER_DATA_TEMPLATE_ALL_HEADERS_ = MASTER_DATA_TEMPLATE_BASE_HEADERS_
  .concat(MASTER_DATA_TEMPLATE_ERP_EXTENSION_HEADERS_);

function masterDataTemplateNormHeader_(value) {
  return String(value == null ? '' : value)
    .trim()
    .toLowerCase()
    .replace(/[\s_/-]+/g, ' ');
}

function masterDataTemplateCanonicalKey_(value) {
  return String(value == null ? '' : value)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

function masterDataTemplateResolveVatRate_(taxGroup) {
  var tax = String(taxGroup || '').trim().toUpperCase();
  if (!tax) return 0;
  if (tax.indexOf('10') > -1) return 0.10;
  if (tax.indexOf('8') > -1) return 0.08;
  if (tax.indexOf('5') > -1) return 0.05;
  return 0;
}

function masterDataTemplateParseNum_(value) {
  if (value === '' || value === null || value === undefined) return NaN;
  if (typeof value === 'number') return isFinite(value) ? value : NaN;
  var cleaned = String(value).replace(/,/g, '').trim();
  if (!cleaned) return NaN;
  var num = Number(cleaned);
  return isFinite(num) ? num : NaN;
}

function masterDataTemplateBoolText_(value, fallbackBool) {
  if (value === true || value === false) return value ? 'TRUE' : 'FALSE';
  var s = String(value == null ? '' : value).trim().toLowerCase();
  if (!s) return fallbackBool ? 'TRUE' : 'FALSE';
  if (['true', '1', 'yes', 'y', 'co', 'có'].indexOf(s) > -1) return 'TRUE';
  if (['false', '0', 'no', 'n', 'khong', 'không'].indexOf(s) > -1) return 'FALSE';
  return fallbackBool ? 'TRUE' : 'FALSE';
}

function releasedProductsResolveMasterSheetForImport_(createMissing) {
  var ss = typeof getMasterSpreadsheet === 'function' ? getMasterSpreadsheet() : null;
  if (!ss && typeof getPurchaseSpreadsheet_ === 'function') {
    ss = getPurchaseSpreadsheet_();
  }
  if (!ss && typeof SpreadsheetApp !== 'undefined' && typeof SpreadsheetApp.getActiveSpreadsheet === 'function') {
    ss = SpreadsheetApp.getActiveSpreadsheet();
  }
  if (!ss) return null;

  var sheet = ss.getSheetByName('Export') || ss.getSheetByName('Query result');
  if (!sheet && typeof getMasterDataSheet_ === 'function') {
    var fallback = getMasterDataSheet_();
    if (fallback) {
      var fname = String(fallback.getName() || '').trim().toLowerCase();
      var blockedNames = [
        'users', 'storeconfigs', 'foodsafetylog', 'invoicelog', 'deliverylogs',
        'config_warehouse', 'config_columnmapping', 'retailposbranches', 'partners',
        'releasedproducts_config', 'releasedproducts_categories', 'releasedproducts_units',
        'warehouselog', 'festivewarehouselog'
      ];
      if (blockedNames.indexOf(fname) === -1) {
        sheet = fallback;
      }
    }
  }
  if (!sheet && createMissing) {
    sheet = ss.insertSheet('Export');
  }
  if (!sheet) return null;

  if (sheet.getLastRow() === 0 || sheet.getLastColumn() === 0) {
    sheet.getRange(1, 1, 1, MASTER_DATA_TEMPLATE_ALL_HEADERS_.length).setValues([MASTER_DATA_TEMPLATE_ALL_HEADERS_]);
    if (typeof sheet.setFrozenRows === 'function') sheet.setFrozenRows(1);
  }
  return sheet;
}

function getMasterDataTemplateSchema(token) {
  return {
    success: true,
    baseHeaders: MASTER_DATA_TEMPLATE_BASE_HEADERS_.slice(),
    extensionHeaders: MASTER_DATA_TEMPLATE_ERP_EXTENSION_HEADERS_.slice(),
    headers: MASTER_DATA_TEMPLATE_ALL_HEADERS_.slice()
  };
}

function masterDataTemplateResolveTargetCol_(normKey, targetColByNorm) {
  if (Object.prototype.hasOwnProperty.call(targetColByNorm, normKey)) {
    return targetColByNorm[normKey];
  }
  if (normKey === 'upc kho trung tam' && Object.prototype.hasOwnProperty.call(targetColByNorm, 'upc cat lai')) {
    return targetColByNorm['upc cat lai'];
  }
  if (normKey === 'upc cat lai' && Object.prototype.hasOwnProperty.call(targetColByNorm, 'upc kho trung tam')) {
    return targetColByNorm['upc kho trung tam'];
  }
  return -1;
}

function importMasterDataTemplateRows(token, payload) {
  var allowed = false;
  if (typeof isUserAdminOrDev_ === 'function') {
    allowed = Boolean(isUserAdminOrDev_(token));
  } else if (typeof purchaseRequireActor_ === 'function') {
    try {
      var resolvedActor = purchaseRequireActor_(token);
      allowed = Boolean(resolvedActor && (resolvedActor.isAdmin || String(resolvedActor.role || '').toLowerCase() === 'developer'));
    } catch (authErr) {
      allowed = false;
    }
  }
  if (!allowed) {
    return {
      success: false,
      message: 'Chỉ tài khoản Admin hoặc Developer mới có quyền import Master Data.'
    };
  }

  var lock = (typeof LockService !== 'undefined' && LockService && typeof LockService.getScriptLock === 'function')
    ? LockService.getScriptLock()
    : null;
  if (lock && !lock.tryLock(30000)) {
    return {
      success: false,
      message: 'Đang có tiến trình cập nhật Master Data khác. Vui lòng thử lại sau.'
    };
  }

  try {
    if (!payload || !Array.isArray(payload.headers) || !Array.isArray(payload.rows)) {
      throw new Error('Dữ liệu import không đúng định dạng (thiếu headers hoặc rows).');
    }

    var incomingHeaders = payload.headers.map(function(h) {
      return String(h == null ? '' : h)
        .replace(/^[=+\-@\t\r\n]+/, '')
        .trim();
    });
    var incomingColByNorm = Object.create(null);
    incomingHeaders.forEach(function(header, idx) {
      var key = masterDataTemplateNormHeader_(header);
      if (!key) return;
      if (Object.prototype.hasOwnProperty.call(incomingColByNorm, key)) {
        throw new Error('Header bị trùng trong file import: ' + header);
      }
      incomingColByNorm[key] = idx;
    });

    var sourceIdIdx = Object.prototype.hasOwnProperty.call(incomingColByNorm, 'product id')
      ? incomingColByNorm['product id']
      : -1;
    if (sourceIdIdx < 0) {
      throw new Error('File import thiếu cột bắt buộc "Product ID".');
    }

    var nonBlankRows = payload.rows.filter(function(row) {
      return Array.isArray(row) && row.some(function(cell) { return cell !== '' && cell !== null && cell !== undefined; });
    });
    if (!nonBlankRows.length) {
      throw new Error('Không có dòng dữ liệu sản phẩm nào để import.');
    }

    var seenBatchIds = Object.create(null);
    nonBlankRows.forEach(function(row, idx) {
      var pid = String(row[sourceIdIdx] == null ? '' : row[sourceIdIdx]).replace(/^(?:MS\s+D365\s+FO|XP\s+FO)\s+/i, '').trim();
      if (!pid) {
        throw new Error('Dòng số ' + (idx + 2) + ' bị trống "Product ID".');
      }
      var pidKey = pid.toLowerCase();
      if (seenBatchIds[pidKey]) {
        throw new Error('Product ID bị trùng lặp trong file import: ' + pid);
      }
      seenBatchIds[pidKey] = true;
    });

    var sheet = releasedProductsResolveMasterSheetForImport_(true);
    if (!sheet) {
      throw new Error('Không thể khởi tạo hoặc truy cập sheet Master Data (Query result).');
    }

    var lastCol = Math.max(1, sheet.getLastColumn());
    var targetHeaders = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function(h) {
      return String(h == null ? '' : h).trim();
    });
    var targetColByNorm = Object.create(null);
    targetHeaders.forEach(function(header, idx) {
      var key = masterDataTemplateNormHeader_(header);
      if (key && !Object.prototype.hasOwnProperty.call(targetColByNorm, key)) {
        targetColByNorm[key] = idx;
      }
    });

    // Mở rộng tiêu đề sheet nếu file import có các cột chuẩn/mở rộng mới chưa tồn tại
    var addedColumns = [];
    incomingHeaders.forEach(function(header) {
      var key = masterDataTemplateNormHeader_(header);
      if (!key) return;
      if (masterDataTemplateResolveTargetCol_(key, targetColByNorm) < 0) {
        targetColByNorm[key] = targetHeaders.length;
        targetHeaders.push(header);
        addedColumns.push(header);
      }
    });
    if (addedColumns.length) {
      sheet.getRange(1, 1, 1, targetHeaders.length).setValues([targetHeaders]);
      lastCol = targetHeaders.length;
    }

    var targetIdIdx = targetColByNorm['product id'];
    var targetBarcodeIdx = Object.prototype.hasOwnProperty.call(targetColByNorm, 'product barcode')
      ? targetColByNorm['product barcode']
      : -1;

    var lastRow = sheet.getLastRow();
    var existingRowMatrix = lastRow > 1
      ? sheet.getRange(2, 1, lastRow - 1, lastCol).getValues()
      : [];

    var existingRowNumById = Object.create(null);
    var existingBarcodeOwner = Object.create(null);
    existingRowMatrix.forEach(function(row, offset) {
      var rawId = String(row[targetIdIdx] == null ? '' : row[targetIdIdx]).replace(/^(?:MS\s+D365\s+FO|XP\s+FO)\s+/i, '').trim();
      if (!rawId) return;
      var idKey = rawId.toLowerCase();
      existingRowNumById[idKey] = { rowNum: offset + 2, arrayIdx: offset, rawId: rawId };
      if (targetBarcodeIdx > -1) {
        var bc = String(row[targetBarcodeIdx] == null ? '' : row[targetBarcodeIdx]).trim();
        if (bc) existingBarcodeOwner[bc.toLowerCase()] = rawId;
      }
    });

    var mode = String(payload.mode || 'upsert').trim().toLowerCase() === 'insert_only' ? 'insert_only' : 'upsert';
    var excludeVatPairs = [];
    Object.keys(incomingColByNorm).forEach(function(normKey) {
      var match = normKey.match(/^(.+?)\s+sales price$/);
      if (!match) return;
      var exKey = match[1] + ' sales price exclude vat';
      if (Object.prototype.hasOwnProperty.call(incomingColByNorm, exKey)) {
        excludeVatPairs.push({
          priceIdx: incomingColByNorm[normKey],
          exIdx: incomingColByNorm[exKey]
        });
      }
    });
    var idxSalesTax = incomingColByNorm['sales tax group id'];

    var addedRows = [];
    var updatedProducts = 0;
    var unchangedProducts = 0;
    var skippedProducts = 0;
    var updatedFields = 0;
    var warnings = [];
    var extSyncPayloads = [];

    nonBlankRows.forEach(function(srcRow) {
      var pid = String(srcRow[sourceIdIdx] == null ? '' : srcRow[sourceIdIdx]).replace(/^(?:MS\s+D365\s+FO|XP\s+FO)\s+/i, '').trim();
      var pidKey = pid.toLowerCase();

      // Chuẩn hóa dòng bản sao để tự tính giá Exclude VAT khi cần
      var workingSrc = srcRow.slice();
      while (workingSrc.length < incomingHeaders.length) workingSrc.push('');
      var vatRate = masterDataTemplateResolveVatRate_(idxSalesTax >= 0 ? workingSrc[idxSalesTax] : '');
      excludeVatPairs.forEach(function(pair) {
        var priceNum = masterDataTemplateParseNum_(workingSrc[pair.priceIdx]);
        var exRaw = String(workingSrc[pair.exIdx] == null ? '' : workingSrc[pair.exIdx]).trim();
        if (isFinite(priceNum) && !exRaw) {
          workingSrc[pair.exIdx] = Math.round(priceNum / (1 + vatRate));
        }
      });

      // Kiểm tra cảnh báo trùng barcode với sản phẩm khác
      var idxBarcodeSrc = incomingColByNorm['product barcode'];
      if (idxBarcodeSrc >= 0) {
        var bcIn = String(workingSrc[idxBarcodeSrc] == null ? '' : workingSrc[idxBarcodeSrc]).trim();
        if (bcIn) {
          var owner = existingBarcodeOwner[bcIn.toLowerCase()];
          if (owner && owner.toLowerCase() !== pidKey) {
            warnings.push('Barcode "' + bcIn + '" của "' + pid + '" đang trùng với "' + owner + '".');
          }
          existingBarcodeOwner[bcIn.toLowerCase()] = owner || pid;
        }
      }

      var existingMeta = existingRowNumById[pidKey];
      var recordObj = Object.create(null);
      incomingHeaders.forEach(function(h, cIdx) {
        var canon = masterDataTemplateCanonicalKey_(h);
        if (canon) recordObj[canon] = workingSrc[cIdx] == null ? '' : workingSrc[cIdx];
      });
      recordObj._productIdClean = pid;

      if (!existingMeta) {
        var outRow = new Array(lastCol).fill('');
        incomingHeaders.forEach(function(h, cIdx) {
          var tIdx = masterDataTemplateResolveTargetCol_(masterDataTemplateNormHeader_(h), targetColByNorm);
          if (tIdx > -1) {
            outRow[tIdx] = workingSrc[cIdx] == null ? '' : workingSrc[cIdx];
          }
        });
        outRow[targetIdIdx] = pid;
        addedRows.push(outRow);
        extSyncPayloads.push(recordObj);
        return;
      }

      if (mode === 'insert_only') {
        skippedProducts++;
        return;
      }

      var currentRow = existingRowMatrix[existingMeta.arrayIdx] ? existingRowMatrix[existingMeta.arrayIdx].slice() : new Array(lastCol).fill('');
      while (currentRow.length < lastCol) currentRow.push('');
      var changedCount = 0;

      incomingHeaders.forEach(function(h, cIdx) {
        var tIdx = masterDataTemplateResolveTargetCol_(masterDataTemplateNormHeader_(h), targetColByNorm);
        if (tIdx < 0 || tIdx === targetIdIdx) return;
        var nextVal = workingSrc[cIdx] == null ? '' : workingSrc[cIdx];
        if (String(nextVal).trim() === '') return;
        var curVal = currentRow[tIdx] == null ? '' : currentRow[tIdx];
        if (String(curVal).trim() !== String(nextVal).trim()) {
          currentRow[tIdx] = nextVal;
          changedCount++;
        }
      });

      if (changedCount > 0) {
        sheet.getRange(existingMeta.rowNum, 1, 1, lastCol).setValues([currentRow]);
        existingRowMatrix[existingMeta.arrayIdx] = currentRow;
        updatedProducts++;
        updatedFields += changedCount;
        extSyncPayloads.push(recordObj);
      } else {
        unchangedProducts++;
      }
    });

    if (addedRows.length) {
      var insertStart = Math.max(2, sheet.getLastRow() + 1);
      sheet.getRange(insertStart, 1, addedRows.length, lastCol).setValues(addedRows);
    }

    // Đồng bộ các trường cấu hình Annam Gourmet Distribution System mở rộng vào ReleasedProducts_Config
    if (payload.syncExtendedConfig !== false && extSyncPayloads.length) {
      try {
        var cfgSheet = releasedProductsEnsureConfigSheet_(true);
        if (cfgSheet) {
          var cfgHeaders = cfgSheet.getRange(1, 1, 1, Math.max(1, cfgSheet.getLastColumn())).getValues()[0].map(function(v) {
            return String(v || '').trim();
          });
          var cfgIdxMap = Object.create(null);
          cfgHeaders.forEach(function(h, idx) {
            cfgIdxMap[masterDataTemplateCanonicalKey_(h)] = idx;
          });
          var cfgIdIdx = cfgIdxMap.productid;
          var cfgLastRow = cfgSheet.getLastRow();
          var cfgRows = cfgLastRow > 1
            ? cfgSheet.getRange(2, 1, cfgLastRow - 1, cfgHeaders.length).getValues()
            : [];
          var cfgRowByPid = Object.create(null);
          cfgRows.forEach(function(row, idx) {
            var k = String(row[cfgIdIdx] || '').trim().toLowerCase();
            if (k) cfgRowByPid[k] = { rowNum: idx + 2, data: row.slice() };
          });

          var cfgNewRows = [];
          var nowIso = new Date().toISOString();
          extSyncPayloads.forEach(function(rec) {
            var pidClean = rec._productIdClean;
            var k = pidClean.toLowerCase();
            var existingCfg = cfgRowByPid[k];
            var hasExtendedValues = Boolean(
              String(rec.costprice || '').trim() ||
              String(rec.purchaseconversionfactor || '').trim() ||
              String(rec.minstocklevel || '').trim() ||
              String(rec.maxstocklevel || '').trim() ||
              String(rec.binlocation || '').trim() ||
              String(rec.storagecondition || '').trim() ||
              String(rec.trackbatchexpiry || '').trim() ||
              String(rec.leadtimedays || '').trim() ||
              String(rec.moq || '').trim() ||
              String(rec.vasaccountstock || '').trim() ||
              String(rec.vasaccountcogs || '').trim() ||
              String(rec.vasaccountrevenue || '').trim() ||
              String(rec.industrysector || '').trim() ||
              String(rec.bomrecipecode || '').trim() ||
              String(rec.notes || '').trim()
            );
            if (!existingCfg && !hasExtendedValues) return;

            var rowBuf = existingCfg ? existingCfg.data.slice() : new Array(cfgHeaders.length).fill('');
            while (rowBuf.length < cfgHeaders.length) rowBuf.push('');
            var setIfPresent = function(cfgKey, val, skipBlank) {
              var cPos = cfgIdxMap[cfgKey];
              if (cPos === undefined) return;
              if (skipBlank && String(val == null ? '' : val).trim() === '') return;
              rowBuf[cPos] = val;
            };
            setIfPresent('productid', pidClean, false);
            setIfPresent('barcode', rec.productbarcode, true);
            setIfPresent('vendorid', rec.vendorid, true);
            setIfPresent('vendorname', rec.vendorname, true);
            setIfPresent('minstock', rec.minstocklevel, true);
            setIfPresent('maxstock', rec.maxstocklevel, true);
            setIfPresent('binlocation', rec.binlocation, true);
            setIfPresent('storagecondition', rec.storagecondition, true);
            if (String(rec.trackbatchexpiry || '').trim() !== '') {
              setIfPresent('trackbatchexpiry', masterDataTemplateBoolText_(rec.trackbatchexpiry, false), false);
            }
            setIfPresent('shelflifedays', rec.shelflife, true);
            setIfPresent('guaranteeshelflife', rec.guaranteeshelflife, true);
            setIfPresent('leadtimedays', rec.leadtimedays, true);
            setIfPresent('moq', rec.moq, true);
            setIfPresent('costprice', rec.costprice, true);
            setIfPresent('purchasecurrency', rec.purchasecurrencyid, true);
            setIfPresent('purchaseunit', rec.purchaseunitid, true);
            setIfPresent('conversionfactor', rec.purchaseconversionfactor, true);
            setIfPresent('vasaccountstock', rec.vasaccountstock, true);
            setIfPresent('vasaccountcogs', rec.vasaccountcogs, true);
            setIfPresent('vasaccountrevenue', rec.vasaccountrevenue, true);
            setIfPresent('status', rec.purchasingstatus, true);
            setIfPresent('notes', rec.notes, true);
            for (var lvl = 1; lvl <= 8; lvl++) {
              setIfPresent('categorylevel' + lvl, rec['categorynamelevel' + lvl], true);
            }
            if (!existingCfg) {
              setIfPresent('createdby', 'Import', false);
              setIfPresent('createdat', nowIso, false);
            }
            setIfPresent('updatedby', 'Import', false);
            setIfPresent('updatedat', nowIso, false);

            if (existingCfg) {
              cfgSheet.getRange(existingCfg.rowNum, 1, 1, cfgHeaders.length).setValues([rowBuf]);
            } else {
              cfgNewRows.push(rowBuf);
            }
          });
          if (cfgNewRows.length) {
            cfgSheet.getRange(Math.max(2, cfgSheet.getLastRow() + 1), 1, cfgNewRows.length, cfgHeaders.length).setValues(cfgNewRows);
          }
        }
      } catch (extErr) {
        warnings.push('Không thể đồng bộ cấu hình mở rộng ReleasedProducts_Config: ' + extErr.message);
      }
    }

    try {
      if (typeof CacheService !== 'undefined' && CacheService && typeof CacheService.getScriptCache === 'function') {
        var sc = CacheService.getScriptCache();
        if (sc) sc.remove('DASHBOARD_PRODUCT_COUNT');
      }
    } catch (cacheErr) {}

    return {
      success: true,
      sheetName: sheet.getName(),
      addedProducts: addedRows.length,
      updatedProducts: updatedProducts,
      updatedFields: updatedFields,
      unchangedProducts: unchangedProducts,
      skippedProducts: skippedProducts,
      totalProcessed: nonBlankRows.length,
      addedColumnsCount: addedColumns.length,
      warnings: warnings
    };
  } catch (err) {
    return {
      success: false,
      message: (err && err.message) ? err.message : String(err)
    };
  } finally {
    if (lock && typeof lock.releaseLock === 'function') {
      try { lock.releaseLock(); } catch (e) {}
    }
  }
}
