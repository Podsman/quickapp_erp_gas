const WAREHOUSE_VOUCHER_SCHEMA_VERSION_ = 1;
const WAREHOUSE_VOUCHER_LEDGER_COLUMNS_ = ['VoucherId', 'OperationId', 'LedgerLineId'];
const WAREHOUSE_VOUCHER_SHEETS_ = {
  vouchers: {
    name: 'WarehouseVouchers',
    headers: [
      'SchemaVersion', 'Id', 'VoucherNumber', 'Type', 'SourceBranch', 'DestinationBranch',
      'VoucherDate', 'Partner', 'Reason', 'Status', 'Version', 'CreatedBy', 'CreatedAt',
      'UpdatedBy', 'UpdatedAt', 'SubmittedBy', 'SubmittedAt', 'ApprovedBy', 'ApprovedAt',
      'ReturnedBy', 'ReturnedAt', 'ReturnReason', 'CancelledBy', 'CancelledAt',
      'ReversedFromVoucherId', 'CurrentPostingOperationId', 'RecoveryError'
    ]
  },
  lines: {
    name: 'WarehouseVoucherLines',
    headers: [
      'SchemaVersion', 'VoucherId', 'Version', 'LineId', 'Code', 'Name', 'Unit',
      'Quantity', 'Price', 'Note', 'LedgerAction', 'SnapshotQty', 'ActualQty', 'Variance'
    ]
  },
  operations: {
    name: 'WarehouseVoucherOperations',
    headers: [
      'SchemaVersion', 'OperationId', 'Actor', 'IdempotencyKey', 'OperationType',
      'RequestHash', 'VoucherId', 'ExpectedLedgerLineIds', 'State', 'ResultJson',
      'CreatedAt', 'CompletedAt', 'Error'
    ]
  },
  audit: {
    name: 'WarehouseVoucherAudit',
    headers: [
      'SchemaVersion', 'EventId', 'VoucherId', 'Actor', 'Branch', 'Action',
      'FromStatus', 'ToStatus', 'Timestamp', 'Reason', 'DetailJson'
    ]
  }
};

function warehouseVoucherEnsureSheets_(createMissing) {
  var spreadsheet = getPurchaseSpreadsheet_();
  var keys = Object.keys(WAREHOUSE_VOUCHER_SHEETS_);
  var result = {};
  var foundCount = 0;

  keys.forEach(function(key) {
    var definition = WAREHOUSE_VOUCHER_SHEETS_[key];
    var sheet = spreadsheet.getSheetByName(definition.name);
    if (sheet) foundCount++;
    if (!sheet && createMissing) sheet = spreadsheet.insertSheet(definition.name);
    if (!sheet) return;
    if (sheet.getLastRow() === 0 && createMissing) {
      sheet.getRange(1, 1, 1, definition.headers.length).setValues([definition.headers]);
      sheet.setFrozenRows(1);
    } else if (sheet.getLastRow() === 0) {
      throw new Error('SCHEMA_NOT_INITIALIZED:' + definition.name + ' chưa có tiêu đề.');
    } else {
      if (sheet.getLastColumn() < definition.headers.length) {
        throw new Error('SCHEMA_MISMATCH:' + definition.name + ' thiếu cột bắt buộc.');
      }
      var headers = sheet.getRange(1, 1, 1, definition.headers.length).getValues()[0];
      for (var i = 0; i < definition.headers.length; i++) {
        if (String(headers[i] || '').trim() !== definition.headers[i]) {
          throw new Error('SCHEMA_MISMATCH:' + definition.name + ' cột ' + (i + 1) + ' không khớp.');
        }
      }
    }
    result[key] = sheet;
  });

  if (!createMissing && foundCount === 0) return null;
  if (!createMissing && foundCount !== keys.length) {
    throw new Error('SCHEMA_NOT_INITIALIZED: Cấu trúc chứng từ kho chưa được khởi tạo đầy đủ.');
  }
  if (createMissing) {
    keys.forEach(function(key) {
      if (!result[key]) {
        var definition = WAREHOUSE_VOUCHER_SHEETS_[key];
        var sheet = spreadsheet.getSheetByName(definition.name);
        if (sheet.getLastRow() === 0) {
          sheet.getRange(1, 1, 1, definition.headers.length).setValues([definition.headers]);
          sheet.setFrozenRows(1);
        }
        result[key] = sheet;
      }
    });
  }
  return result;
}

function warehouseVoucherEnsureLedgerMetadataForSheet_(sheet, name, createMissing) {
  var baseHeaders = PURCHASE_SHEETS_.warehouse.headers;
  if (!sheet) {
    if (!createMissing) throw new Error('SCHEMA_NOT_INITIALIZED: Không tìm thấy ' + name + '.');
    sheet = getPurchaseSpreadsheet_().insertSheet(name);
  }
  if (sheet.getLastRow() === 0 && createMissing) {
    sheet.getRange(1, 1, 1, baseHeaders.length).setValues([baseHeaders]);
    sheet.setFrozenRows(1);
  }
  if (sheet.getLastRow() === 0 || sheet.getLastColumn() < baseHeaders.length) {
    throw new Error('SCHEMA_MISMATCH: ' + name + ' chưa có schema nền hợp lệ.');
  }
  var current = sheet.getRange(1, 1, 1, baseHeaders.length).getValues()[0];
  for (var i = 0; i < baseHeaders.length; i++) {
    if (String(current[i] || '').trim() !== baseHeaders[i]) {
      throw new Error('SCHEMA_MISMATCH: ' + name + ' cột ' + (i + 1) + ' không khớp.');
    }
  }
  var lastColumn = sheet.getLastColumn();
  if (lastColumn === baseHeaders.length) {
    sheet.getRange(1, baseHeaders.length + 1, 1, WAREHOUSE_VOUCHER_LEDGER_COLUMNS_.length)
      .setValues([WAREHOUSE_VOUCHER_LEDGER_COLUMNS_]);
    return sheet;
  }
  warehouseVoucherValidateLedgerMetadataForSheet_(sheet, name);
  return sheet;
}

function warehouseVoucherValidateLedgerMetadataForSheet_(sheet, name) {
  var baseHeaders = PURCHASE_SHEETS_.warehouse.headers;
  if (!sheet || sheet.getLastRow() === 0 || sheet.getLastColumn() < baseHeaders.length) {
    throw new Error('SCHEMA_MISMATCH: ' + name + ' chưa có schema nền hợp lệ.');
  }
  var current = sheet.getRange(1, 1, 1, baseHeaders.length).getValues()[0];
  for (var i = 0; i < baseHeaders.length; i++) {
    if (String(current[i] || '').trim() !== baseHeaders[i]) {
      throw new Error('SCHEMA_MISMATCH: ' + name + ' cột ' + (i + 1) + ' không khớp.');
    }
  }
  var lastColumn = sheet.getLastColumn();
  if (lastColumn === baseHeaders.length) {
    throw new Error('SCHEMA_NOT_INITIALIZED: Admin cần chạy setupWarehouseVoucherBackend để thêm metadata cho ' + name + '.');
  }
  if (lastColumn !== baseHeaders.length + WAREHOUSE_VOUCHER_LEDGER_COLUMNS_.length) {
    throw new Error('SCHEMA_MISMATCH: ' + name + ' có các cột mở rộng chưa được nhận diện.');
  }
  var metadata = sheet.getRange(1, baseHeaders.length + 1, 1, WAREHOUSE_VOUCHER_LEDGER_COLUMNS_.length).getValues()[0];
  for (var j = 0; j < WAREHOUSE_VOUCHER_LEDGER_COLUMNS_.length; j++) {
    if (String(metadata[j] || '').trim() !== WAREHOUSE_VOUCHER_LEDGER_COLUMNS_[j]) {
      throw new Error('SCHEMA_MISMATCH: Metadata ' + name + ' không khớp.');
    }
  }
}

function warehouseVoucherEnsureLedgerMetadata_() {
  var spreadsheet = getPurchaseSpreadsheet_();
  warehouseVoucherEnsureLedgerMetadataForSheet_(
    spreadsheet.getSheetByName('WarehouseLog'), 'WarehouseLog', false
  );
  var festiveSheet = spreadsheet.getSheetByName('FestiveWarehouseLog');
  if (!festiveSheet) {
    festiveSheet = spreadsheet.insertSheet('FestiveWarehouseLog');
  }
  warehouseVoucherEnsureLedgerMetadataForSheet_(festiveSheet, 'FestiveWarehouseLog', true);
}

function warehouseVoucherValidateLedgerMetadata_() {
  var spreadsheet = getPurchaseSpreadsheet_();
  warehouseVoucherValidateLedgerMetadataForSheet_(
    spreadsheet.getSheetByName('WarehouseLog'), 'WarehouseLog'
  );
  var festiveSheet = spreadsheet.getSheetByName('FestiveWarehouseLog');
  if (!festiveSheet) return;
  if (warehouseFestiveMappingsOrEmpty_().length) {
    warehouseVoucherValidateLedgerMetadataForSheet_(festiveSheet, 'FestiveWarehouseLog');
  }
}

function warehouseVoucherMigrateFestiveLedger_() {
  var mappings = warehouseFestiveMappingsOrEmpty_();
  if (!mappings.length) {
    var unconfiguredSource = getPurchaseSpreadsheet_().getSheetByName('WarehouseLog');
    var unconfiguredRows = unconfiguredSource && unconfiguredSource.getLastRow() > 1
      ? unconfiguredSource.getRange(2, 1, unconfiguredSource.getLastRow() - 1, 16).getValues()
      : [];
    var hasUnmappedFestiveRows = unconfiguredRows.some(function(row) {
      return /(?:^|[_\s-])FESTIVE$/i.test(String(row[7] || '').trim());
    });
    if (hasUnmappedFestiveRows) {
      throw new Error('FESTIVE_CONFIG_MISSING: Không thể chuyển dữ liệu Festive khi thiếu ánh xạ Festive Warehouse trong Config_Warehouse.');
    }
    return 0;
  }

  var lock = LockService.getScriptLock();
  var acquired = false;
  try {
    lock.waitLock(15000);
    acquired = true;
    var spreadsheet = getPurchaseSpreadsheet_();
    var source = spreadsheet.getSheetByName('WarehouseLog');
    var destination = spreadsheet.getSheetByName('FestiveWarehouseLog');
    warehouseVoucherValidateLedgerMetadataForSheet_(source, 'WarehouseLog');
    warehouseVoucherValidateLedgerMetadataForSheet_(destination, 'FestiveWarehouseLog');

    var festiveCodes = {};
    mappings.forEach(function(mapping) { festiveCodes[mapping.code] = true; });
    var sourceRows = source.getLastRow() > 1
      ? source.getRange(2, 1, source.getLastRow() - 1, 16).getValues()
      : [];
    var sourceFestiveRows = [];
    var seenSourceIds = {};
    sourceRows.forEach(function(row, index) {
      var rowBranch = String(row[7] || '').trim().toUpperCase();
      if (!festiveCodes[rowBranch]) return;

      var ledgerLineId = String(row[15] || '').trim();
      if (!ledgerLineId) {
        ledgerLineId = 'MIGRATED:' + purchaseHash_(JSON.stringify({
          sourceRow: index + 2,
          values: row.slice(0, 15)
        }));
        source.getRange(index + 2, 16).setValue(ledgerLineId);
        row[15] = ledgerLineId;
      }
      if (seenSourceIds[ledgerLineId]) {
        throw new Error('LEDGER_CONFLICT: LedgerLineId bị trùng trong WarehouseLog khi chuyển dữ liệu Festive.');
      }
      seenSourceIds[ledgerLineId] = true;
      sourceFestiveRows.push({ rowNumber: index + 2, values: row, ledgerLineId: ledgerLineId });
    });

    var destinationRows = destination.getLastRow() > 1
      ? destination.getRange(2, 1, destination.getLastRow() - 1, 16).getValues()
      : [];
    var destinationById = {};
    destinationRows.forEach(function(row, index) {
      var ledgerLineId = String(row[15] || '').trim();
      if (!ledgerLineId) return;
      if (destinationById[ledgerLineId]) {
        throw new Error('LEDGER_CONFLICT: LedgerLineId bị trùng trong FestiveWarehouseLog.');
      }
      destinationById[ledgerLineId] = { rowNumber: index + 2, values: row };
    });

    var rowsToAppend = [];
    sourceFestiveRows.forEach(function(entry) {
      var existing = destinationById[entry.ledgerLineId];
      if (!existing) {
        rowsToAppend.push(entry.values);
        return;
      }
      for (var column = 0; column < 16; column++) {
        if (String(existing.values[column] || '') !== String(entry.values[column] || '')) {
          throw new Error('LEDGER_CONFLICT: Dữ liệu đã chuyển khác dòng nguồn ' + entry.rowNumber + '.');
        }
      }
    });
    if (rowsToAppend.length) {
      destination.getRange(destination.getLastRow() + 1, 1, rowsToAppend.length, 16).setValues(rowsToAppend);
    }

    var verifiedRows = destination.getLastRow() > 1
      ? destination.getRange(2, 1, destination.getLastRow() - 1, 16).getValues()
      : [];
    var verifiedById = {};
    verifiedRows.forEach(function(row) {
      var ledgerLineId = String(row[15] || '').trim();
      if (!ledgerLineId) return;
      if (verifiedById[ledgerLineId]) {
        throw new Error('LEDGER_CONFLICT: LedgerLineId bị trùng sau khi chuyển dữ liệu Festive.');
      }
      verifiedById[ledgerLineId] = row;
    });
    sourceFestiveRows.forEach(function(entry) {
      var verified = verifiedById[entry.ledgerLineId];
      if (!verified) throw new Error('LEDGER_INCOMPLETE: Chưa xác minh được dòng Festive ' + entry.rowNumber + '.');
      for (var column = 0; column < 16; column++) {
        if (String(verified[column] || '') !== String(entry.values[column] || '')) {
          throw new Error('LEDGER_CONFLICT: Dòng Festive ' + entry.rowNumber + ' không khớp sau khi chuyển.');
        }
      }
    });

    sourceFestiveRows.sort(function(a, b) { return b.rowNumber - a.rowNumber; });
    sourceFestiveRows.forEach(function(entry) { warehouseSafeDeleteRows_(source, entry.rowNumber, 1); });
    return sourceFestiveRows.length;
  } finally {
    if (acquired) lock.releaseLock();
  }
}

function setupWarehouseVoucherBackend(token) {
  try {
    var actor = purchaseRequireActor_(token, ['admin', 'superadmin']);
    if (!actor.isGlobal) {
      return purchaseResult_(false, 'FORBIDDEN', 'Chỉ quản trị viên toàn hệ thống mới được khởi tạo cấu trúc chứng từ kho.');
    }
    warehouseVoucherEnsureSheets_(true);
    warehouseVoucherEnsureLedgerMetadata_();
    var migratedRows = warehouseVoucherMigrateFestiveLedger_();
    return purchaseResult_(true, 'OK', 'Đã khởi tạo cấu trúc chứng từ kho và chuyển ' + migratedRows + ' dòng Festive.');
  } catch (error) {
    return warehouseVoucherErrorResult_(error, 'SETUP_FAILED');
  }
}

function warehouseGetReconciliationStatus(token) {
  try {
    var actor = purchaseRequireActor_(token);
    var spreadsheet = getPurchaseSpreadsheet_();
    var items = [];
    var pendingStatuses = ['DRAFT', 'PENDING_APPROVAL', 'POSTING', 'PROCESSING', 'PREPARING', 'RECOVERY_REQUIRED', 'PENDING'];

    var receipts = spreadsheet.getSheetByName('PurchaseReceipts');
    if (receipts && receipts.getLastRow() >= 2) {
      var receiptData = receipts.getDataRange().getValues();
      var receiptHeaders = receiptData[0].map(function(h) { return String(h || '').trim(); });
      var receiptStatusIdx = receiptHeaders.indexOf('Status');
      var receiptIdIdx = receiptHeaders.indexOf('ReceiptId');
      var receiptBranchIdx = receiptHeaders.indexOf('Branch');
      var receiptErrorIdx = receiptHeaders.indexOf('Error');
      for (var r = 1; r < receiptData.length; r++) {
        var status = String(receiptData[r][receiptStatusIdx] || '').trim().toUpperCase();
        var branch = String(receiptData[r][receiptBranchIdx] || '').trim();
        if (pendingStatuses.includes(status) &&
            (actor.isGlobal || !branch || (actor.allowedStores || []).includes(branch))) {
          items.push({
            type: 'PURCHASE_RECEIPT',
            id: String(receiptData[r][receiptIdIdx] || ''),
            status: status,
            branch: branch,
            error: receiptErrorIdx >= 0 ? String(receiptData[r][receiptErrorIdx] || '') : ''
          });
        }
      }
    }

    var vouchers = spreadsheet.getSheetByName('WarehouseVouchers');
    if (vouchers && vouchers.getLastRow() >= 2) {
      var voucherData = vouchers.getDataRange().getValues();
      var voucherHeaders = voucherData[0].map(function(h) { return String(h || '').trim(); });
      var voucherStatusIdx = voucherHeaders.indexOf('Status');
      var voucherIdIdx = voucherHeaders.indexOf('Id');
      var voucherNumberIdx = voucherHeaders.indexOf('VoucherNumber');
      var voucherBranchIdx = voucherHeaders.indexOf('SourceBranch');
      var voucherErrorIdx = voucherHeaders.indexOf('RecoveryError');
      for (var v = 1; v < voucherData.length; v++) {
        var voucherStatus = String(voucherData[v][voucherStatusIdx] || '').trim().toUpperCase();
        var voucherBranch = String(voucherData[v][voucherBranchIdx] || '').trim();
        if (pendingStatuses.includes(voucherStatus) &&
            (actor.isGlobal || !voucherBranch || (actor.allowedStores || []).includes(voucherBranch))) {
          items.push({
            type: 'WAREHOUSE_VOUCHER',
            id: String(voucherData[v][voucherIdIdx] || ''),
            number: String(voucherData[v][voucherNumberIdx] || ''),
            status: voucherStatus,
            branch: voucherBranch,
            error: voucherErrorIdx >= 0 ? String(voucherData[v][voucherErrorIdx] || '') : ''
          });
        }
      }
    }

    var warehouseLog = spreadsheet.getSheetByName('WarehouseLog');
    if (warehouseLog && warehouseLog.getLastRow() >= 2) {
      var logData = warehouseLog.getDataRange().getValues();
      for (var w = 1; w < logData.length; w++) {
        var logStatus = String(logData[w][11] || '').trim().toUpperCase();
        var logBranch = String(logData[w][7] || '').trim();
        if (pendingStatuses.includes(logStatus) &&
            (actor.isGlobal || !logBranch || (actor.allowedStores || []).includes(logBranch))) {
          items.push({
            type: 'WAREHOUSE_LEDGER',
            id: String(logData[w][9] || ''),
            status: logStatus,
            branch: logBranch,
            error: ''
          });
        }
      }
    }
    return purchaseResult_(true, 'OK', 'Đã đối soát danh sách chứng từ cần hoàn tất.', {
      completeness: items.length === 0 ? 'READY' : 'INCOMPLETE',
      pendingCount: items.length,
      items: items
    });
  } catch (error) {
    if (error && error.success === false) return error;
    return purchaseResult_(false, 'RECONCILIATION_ERROR', 'Không thể đối soát chứng từ kho: ' + String(error && error.message || error));
  }
}

function warehouseVoucherRequiredSheets_() {
  var sheets = warehouseVoucherEnsureSheets_(false);
  if (!sheets) throw new Error('SCHEMA_NOT_INITIALIZED: Admin cần chạy setupWarehouseVoucherBackend trước khi dùng vòng đời chứng từ kho.');
  warehouseVoucherValidateLedgerMetadata_();
  return sheets;
}

function warehouseVoucherRows_(sheet, key) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  var headers = WAREHOUSE_VOUCHER_SHEETS_[key].headers;
  var values = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
  return values.map(function(row, index) {
    var record = { _row: index + 2 };
    headers.forEach(function(header, column) { record[header] = row[column]; });
    return record;
  });
}

function warehouseVoucherAppendRecord_(sheet, key, record) {
  var row = WAREHOUSE_VOUCHER_SHEETS_[key].headers.map(function(header) {
    return record[header] === undefined ? '' : record[header];
  });
  sheet.getRange(sheet.getLastRow() + 1, 1, 1, row.length).setValues([row]);
  return sheet.getLastRow();
}

function warehouseVoucherWriteRecord_(sheet, key, record) {
  var row = WAREHOUSE_VOUCHER_SHEETS_[key].headers.map(function(header) {
    return record[header] === undefined ? '' : record[header];
  });
  sheet.getRange(record._row, 1, 1, row.length).setValues([row]);
}

function warehouseVoucherLineRecords_(sheets, voucherId, version) {
  var rows = warehouseVoucherRows_(sheets.lines, 'lines').filter(function(line) {
    return String(line.VoucherId) === String(voucherId);
  });
  var targetVersion = version;
  if (targetVersion === undefined || targetVersion === null) {
    targetVersion = rows.reduce(function(maximum, line) {
      return Math.max(maximum, Number(line.Version) || 0);
    }, 0);
  }
  return rows.filter(function(line) {
    return Number(line.Version) === Number(targetVersion);
  }).map(function(line) {
    return {
      lineId: String(line.LineId),
      code: String(line.Code),
      name: String(line.Name),
      unit: String(line.Unit),
      quantity: Number(line.Quantity) || 0,
      price: Number(line.Price) || 0,
      note: String(line.Note || ''),
      ledgerAction: String(line.LedgerAction || ''),
      snapshotQty: line.SnapshotQty === '' ? null : Number(line.SnapshotQty),
      actualQty: line.ActualQty === '' ? null : Number(line.ActualQty),
      variance: line.Variance === '' ? null : Number(line.Variance)
    };
  });
}

function warehouseVoucherMaxLineVersion_(sheets, voucherId) {
  return warehouseVoucherRows_(sheets.lines, 'lines').reduce(function(maximum, line) {
    return String(line.VoucherId) === String(voucherId)
      ? Math.max(maximum, Number(line.Version) || 0)
      : maximum;
  }, 0);
}

function warehouseVoucherApplyStockTakeCounts_(lines, items) {
  if (!Array.isArray(items) || !items.length) throw new Error('VALIDATION: Chưa nhập số đếm nào.');
  var lineById = {};
  lines.forEach(function(line) { lineById[line.lineId] = line; });
  var seen = {};
  items.forEach(function(item) {
    var lineId = String(item && item.lineId || '');
    var actualQty = Number(item && item.actualQty);
    var line = lineById[lineId];
    if (!line || seen[lineId] || !isFinite(actualQty) || actualQty < 0) {
      throw new Error('VALIDATION: Dòng kiểm kê không hợp lệ hoặc bị lặp.');
    }
    seen[lineId] = true;
    line.actualQty = actualQty;
    line.variance = actualQty - Number(line.snapshotQty);
    line.quantity = Math.abs(line.variance);
    line.ledgerAction = line.variance >= 0 ? 'IMPORT' : 'EXPORT';
    line.note = String(item.note || '');
  });
  return seen;
}

function warehouseVoucherLineRow_(voucherId, version, line) {
  return [
    WAREHOUSE_VOUCHER_SCHEMA_VERSION_, voucherId, version, line.lineId, line.code,
    line.name, line.unit, line.quantity, line.price, line.note, line.ledgerAction,
    line.snapshotQty === null || line.snapshotQty === undefined ? '' : line.snapshotQty,
    line.actualQty === null || line.actualQty === undefined ? '' : line.actualQty,
    line.variance === null || line.variance === undefined ? '' : line.variance
  ];
}

function warehouseVoucherAppendRows_(sheet, rows) {
  var start = sheet.getLastRow() + 1;
  if (typeof sheet.getMaxRows === 'function') {
    var capacity = sheet.getMaxRows();
    var extra = start + rows.length - 1 - capacity;
    if (extra > 0) sheet.insertRowsAfter(capacity, extra);
  }
  sheet.getRange(start, 1, rows.length, rows[0].length).setValues(rows);
}

function warehouseVoucherWriteLines_(sheets, voucherId, version, lines) {
  if (!lines.length) return;
  var rows = lines.map(function(line) { return warehouseVoucherLineRow_(voucherId, version, line); });
  warehouseVoucherAppendRows_(sheets.lines, rows);
}

function warehouseVoucherFefoAllocations_(record, lines) {
  if (String(record.Type || '').toUpperCase() !== 'EXPORT' || record.ReversedFromVoucherId) return [];
  var marker = /\[\[FEFO:([^\]]+)\]\]/g;
  var allocations = [];
  lines.forEach(function(line) {
    var note = String(line.note || '');
    var matches = [];
    var match;
    while ((match = marker.exec(note)) !== null) matches.push(match[1]);
    marker.lastIndex = 0;
    if (note.indexOf('[[FEFO:') !== -1 && !matches.length) {
      throw new Error('VALIDATION: Thông tin phân bổ FEFO trong ghi chú phiếu không hợp lệ.');
    }
    if (!matches.length) return;

    var allocatedForLine = 0;
    matches.forEach(function(encoded) {
      var allocation;
      try {
        allocation = JSON.parse(decodeURIComponent(encoded));
      } catch (error) {
        throw new Error('VALIDATION: Không đọc được thông tin phân bổ FEFO.');
      }
      var batchId = String(allocation.batchId || '').trim();
      var sku = String(allocation.sku || '').trim().toUpperCase();
      var lot = String(allocation.lot || '').trim();
      var branch = String(allocation.branch || '').trim().toUpperCase();
      var orderNumber = String(allocation.orderNumber || '').trim();
      var quantity = Number(allocation.quantity);
      if (!batchId || !sku || !lot || !branch || !orderNumber ||
          sku !== String(line.code || '').trim().toUpperCase() ||
          branch !== String(record.SourceBranch || '').trim().toUpperCase() ||
          !isFinite(quantity) || quantity <= 0) {
        throw new Error('VALIDATION: Phân bổ FEFO không khớp mã hàng hoặc kho xuất.');
      }
      allocatedForLine += quantity;
      var existing = allocations.find(function(item) { return item.batchId === batchId; });
      if (existing) {
        if (existing.sku !== sku || existing.lot !== lot || existing.branch !== branch ||
            existing.orderNumber !== orderNumber) {
          throw new Error('VALIDATION: Một mã lô FEFO có thông tin không nhất quán.');
        }
        existing.quantity += quantity;
      } else {
        allocations.push({
          batchId: batchId,
          sku: sku,
          lot: lot,
          branch: branch,
          orderNumber: orderNumber,
          quantity: quantity
        });
      }
    });
    if (Math.abs(allocatedForLine - Number(line.quantity || 0)) > 0.000001) {
      throw new Error('VALIDATION: Số lượng dòng hàng phải khớp tổng phân bổ FEFO cho mã ' + line.code + '.');
    }
  });
  if (!allocations.length) return allocations;

  var spreadsheet = getPurchaseSpreadsheet_();
  var batchSheet = initOrGetFefoSheet_(spreadsheet);
  var batchData = batchSheet.getDataRange().getValues();
  var batchById = Object.create(null);
  batchData.slice(1).forEach(function(row) {
    var id = String(row[0] || '').trim();
    if (!id) return;
    if (batchById[id]) throw new Error('SCHEMA_MISMATCH: Mã lô FEFO bị trùng trong FEFO_Inventory.');
    batchById[id] = row;
  });
  var allocatedByBatch = fefoPostedAllocationTotals_(spreadsheet, true, record.Id);
  allocations.forEach(function(allocation) {
    var row = batchById[allocation.batchId];
    if (!row ||
        String(row[1] || '').trim().toUpperCase() !== allocation.sku ||
        String(row[7] || '').trim() !== allocation.lot ||
        String(row[8] || '').trim().toUpperCase() !== allocation.branch) {
      throw new Error('VALIDATION: Không tìm thấy lô FEFO khớp mã hàng và kho trong dữ liệu chuẩn.');
    }
    var status = String(row[20] || '').trim().toUpperCase();
    if (status && !['ACTIVE', 'AVAILABLE', 'NORMAL'].includes(status)) {
      throw new Error('VALIDATION: Lô ' + allocation.lot + ' không còn trạng thái khả dụng.');
    }
    var expiryValue = row[11] instanceof Date ? row[11] : new Date(String(row[11] || '').slice(0, 10) + 'T00:00:00');
    var today = new Date();
    today.setHours(0, 0, 0, 0);
    if (isNaN(expiryValue.getTime()) || expiryValue < today) {
      throw new Error('VALIDATION: Lô ' + allocation.lot + ' đã hết hạn hoặc thiếu ngày HSD hợp lệ.');
    }
    var available = (Number(row[12]) || 0) - (allocatedByBatch[allocation.batchId] || 0);
    if (allocation.quantity > available + 0.000001) {
      throw new Error('STOCK_CONFLICT: Tồn khả dụng lô ' + allocation.lot + ' đã thay đổi. Hãy tải lại FEFO.');
    }
  });
  return allocations;
}

function warehouseVoucherRecordFefoAllocations_(record, allocations, actor) {
  if (!allocations.length) return;
  var spreadsheet = getPurchaseSpreadsheet_();
  var sheet = fefoAllocationsSheet_(spreadsheet, true);
  var existingRows = sheet.getLastRow() > 1
    ? sheet.getRange(2, 1, sheet.getLastRow() - 1, FEFO_ALLOCATIONS_HEADERS_.length).getValues()
    : [];
  var existingByBatch = Object.create(null);
  existingRows.forEach(function(row) {
    if (String(row[0] || '').trim() !== String(record.Id)) return;
    var batchId = String(row[2] || '').trim();
    if (!batchId || existingByBatch[batchId]) {
      throw new Error('LEDGER_CONFLICT: Phân bổ FEFO bị trùng trong cùng chứng từ.');
    }
    existingByBatch[batchId] = row;
  });
  var rowsToAppend = [];
  allocations.forEach(function(allocation) {
    var existing = existingByBatch[allocation.batchId];
    if (existing) {
      if (String(existing[3]) !== allocation.sku || String(existing[4]) !== allocation.lot ||
          String(existing[5]).toUpperCase() !== allocation.branch ||
          Number(existing[6]) !== allocation.quantity ||
          String(existing[7]) !== allocation.orderNumber) {
        throw new Error('LEDGER_CONFLICT: Phân bổ FEFO đã ghi không khớp ý định chứng từ.');
      }
      return;
    }
    rowsToAppend.push([
      String(record.Id), String(record.VoucherNumber), allocation.batchId, allocation.sku,
      allocation.lot, allocation.branch, allocation.quantity, allocation.orderNumber,
      new Date(), String(actor.username || '')
    ]);
  });
  if (rowsToAppend.length) {
    sheet.getRange(sheet.getLastRow() + 1, 1, rowsToAppend.length, FEFO_ALLOCATIONS_HEADERS_.length)
      .setValues(rowsToAppend);
  }
}

function warehouseVoucherType_(action) {
  var normalized = String(action || '').trim().toUpperCase();
  var types = {
    IMPORT: 'IMPORT', PNK: 'IMPORT',
    EXPORT: 'EXPORT', PXK: 'EXPORT',
    RETURN: 'RETURN', PRT: 'RETURN',
    TRANSFER: 'TRANSFER', PCK: 'TRANSFER',
    ADJUSTMENT: 'ADJUSTMENT',
    MOVEMENT_JOURNAL: 'MOVEMENT_JOURNAL',
    MJ: 'MOVEMENT_JOURNAL'
  };
  return types[normalized] || '';
}

function warehouseVoucherIsSensitive_(voucher) {
  return !!voucher.ReversedFromVoucherId ||
    ['TRANSFER', 'ADJUSTMENT', 'STOCKTAKE'].includes(String(voucher.Type || '').toUpperCase());
}

function warehouseVoucherIsManager_(actor) {
  return ['admin', 'superadmin', 'manager'].includes(String(actor.role || '').toLowerCase());
}

function warehouseVoucherRequireBranchAccess_(actor, voucher, knownFestiveMappings) {
  if (String(voucher.Type).toUpperCase() === 'TRANSFER') {
    warehouseResolveAuthorizedWarehouse_(actor, voucher.SourceBranch, knownFestiveMappings);
    warehouseResolveAuthorizedWarehouse_(actor, voucher.DestinationBranch, knownFestiveMappings);
  } else {
    warehouseResolveAuthorizedWarehouse_(actor, voucher.SourceBranch, knownFestiveMappings);
  }
}

var WAREHOUSE_BULK_LINE_LIMIT_ = 25000;

function warehouseVoucherNormalizeLines_(type, items) {
  var limit = type === 'MOVEMENT_JOURNAL' || type === 'MJ' ? WAREHOUSE_BULK_LINE_LIMIT_ : 1000;
  if (!Array.isArray(items) || items.length < 1 || items.length > limit) {
    throw new Error('VALIDATION: Chứng từ phải có từ 1 đến ' + limit + ' dòng hàng.');
  }
  // A single random namespace keeps IDs unique without a service call per MJ row.
  var batchId = items.length > 1000 ? Utilities.getUuid() + '-' : '';
  var seenIndex = Object.create(null);
  var mergedLines = [];
  var isAdjustment = (type === 'ADJUSTMENT' || type === 'MOVEMENT_JOURNAL' || type === 'MJ');

  for (var i = 0; i < items.length; i++) {
    var item = items[i];
    var code = String(item && (item.code || item.itemNumber) || '').trim();
    var name = String(item && (item.name || item.nameVn) || '').trim();
    var unit = String(item && item.unit || '').trim();
    var note = String(item && item.note || '').trim();
    var price = item && item.price !== undefined ? Number(item.price) : 0;
    var quantity;
    var signedDelta = 0;
    var ledgerAction = type;
    if (!code || !name || !isFinite(price) || price < 0) {
      throw new Error('VALIDATION: Dòng hàng thiếu mã/tên hoặc đơn giá không hợp lệ.');
    }
    if (isAdjustment) {
      var delta = Number(item.delta !== undefined ? item.delta : item.quantity);
      if (!isFinite(delta) || delta === 0) throw new Error('VALIDATION: Chênh lệch điều chỉnh phải là số hữu hạn khác 0.');
      signedDelta = delta;
      quantity = Math.abs(delta);
      ledgerAction = delta > 0 ? 'IMPORT' : 'EXPORT';
    } else {
      quantity = Number(item.quantity !== undefined ? item.quantity : item.qty);
      if (!isFinite(quantity) || quantity <= 0) {
        throw new Error('VALIDATION: Số lượng phải là số hữu hạn lớn hơn 0.');
      }
    }

    var duplicateKey = code.toUpperCase();
    // Tự động cộng dồn theo mã sản phẩm nếu trùng mã trong cùng chứng từ
    if (Object.prototype.hasOwnProperty.call(seenIndex, duplicateKey)) {
      var existing = mergedLines[seenIndex[duplicateKey]];
      if (isAdjustment) {
        var combinedDelta = (existing._signedDelta || 0) + signedDelta;
        existing._signedDelta = combinedDelta;
        existing.quantity = Math.abs(combinedDelta);
        existing.ledgerAction = combinedDelta >= 0 ? 'IMPORT' : 'EXPORT';
      } else {
        existing.quantity = Number(existing.quantity || 0) + quantity;
      }
      if (!existing.price && price > 0) existing.price = price;
      if (note && (!existing.note || existing.note.indexOf(note) === -1)) {
        existing.note = existing.note ? (existing.note + '; ' + note) : note;
      }
      continue;
    }

    seenIndex[duplicateKey] = mergedLines.length;
    mergedLines.push({
      lineId: batchId ? batchId + i : Utilities.getUuid(),
      code: code,
      name: name,
      unit: unit || 'Cái',
      quantity: quantity,
      price: price,
      note: note,
      ledgerAction: ledgerAction,
      snapshotQty: null,
      actualQty: null,
      variance: null,
      _signedDelta: signedDelta
    });
  }

  return mergedLines.filter(function(line) {
    delete line._signedDelta;
    return Number(line.quantity || 0) > 0;
  });
}

function warehouseValidateLinesVendorMatch_(type, partnerCode, partnerName, lines) {
  if (type !== 'IMPORT' && type !== 'EXPORT') return;
  var pCode = String(partnerCode || '').trim().toLowerCase();
  var pName = String(partnerName || '').trim().toLowerCase();
  if (!pCode && !pName) return;
  if (pName === 'khách vãng lai / ncc' || pName === 'khách vãng lai') return;

  try {
    var sheet = null;
    if (typeof getMasterSpreadsheet === 'function') {
      var masterSs = getMasterSpreadsheet();
      if (masterSs) {
        var sheetName = (typeof SHEET_DATA !== 'undefined' && SHEET_DATA) ? SHEET_DATA : 'Export';
        sheet = masterSs.getSheetByName(sheetName) || masterSs.getSheetByName('Export') || masterSs.getSheetByName('Query result');
      }
    }
    if (!sheet && typeof getMasterDataSheet_ === 'function') {
      sheet = getMasterDataSheet_();
    }
    if (!sheet || sheet.getLastRow() < 2) return;
    var lastRow = sheet.getLastRow();
    var lastCol = sheet.getLastColumn();
    var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function(h) {
      return String(h || '').trim().toLowerCase();
    });
    var vidIdx = headers.indexOf('vendor id');
    if (vidIdx === -1 && lastCol > 37) vidIdx = 37;
    var vnameIdx = headers.indexOf('vendor name');
    if (vnameIdx === -1 && lastCol > 38) vnameIdx = 38;
    if (vidIdx === -1 && vnameIdx === -1) return;

    var data = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
    var prodVendorMap = {};
    var knownVendors = {};
    for (var i = 0; i < data.length; i++) {
      var row = data[i];
      var rawId = String(row[0] || '').trim().replace(/^0+/, '').toUpperCase();
      var fullId = String(row[0] || '').trim().toUpperCase();
      var vid = vidIdx >= 0 ? String(row[vidIdx] || '').trim() : '';
      var vname = vnameIdx >= 0 ? String(row[vnameIdx] || '').trim() : '';
      if (!vid && !vname) continue;
      if (vid) knownVendors[vid.toLowerCase()] = true;
      if (vname) knownVendors[vname.toLowerCase()] = true;
      var info = { vid: vid, vname: vname };
      if (rawId) prodVendorMap[rawId] = info;
      if (fullId) prodVendorMap[fullId] = info;
    }

    // Chỉ kiểm tra khi đối tác được chọn là một NCC có trong Master Data
    var isKnownVendor = (pCode && knownVendors[pCode]) || (pName && knownVendors[pName]);
    if (!isKnownVendor) return;

    for (var j = 0; j < lines.length; j++) {
      var line = lines[j];
      var c1 = String(line.code || '').trim().toUpperCase();
      var c2 = c1.replace(/^0+/, '');
      var pv = prodVendorMap[c1] || prodVendorMap[c2];
      if (!pv) continue;
      var matchVid = pCode && pv.vid && pv.vid.toLowerCase() === pCode;
      var matchVname = pName && pv.vname && pv.vname.toLowerCase() === pName;
      if (!matchVid && !matchVname) {
        throw new Error('VALIDATION: Mã hàng [' + line.code + '] thuộc NCC [' + (pv.vid ? pv.vid + ' - ' : '') + (pv.vname || '') + '], không thuộc NCC đã chọn [' + (partnerCode || partnerName) + '].');
      }
    }
  } catch (err) {
    if (err && String(err.message || '').indexOf('VALIDATION:') === 0) {
      throw err;
    }
  }
}

function warehouseNormalizeDateString_(rawDate) {
  if (!rawDate) return '';
  if (rawDate instanceof Date) return Utilities.formatDate(rawDate, getSystemTimeZone_(), 'yyyy-MM-dd');
  var str = String(rawDate).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    return isNaN(new Date(str).getTime()) ? '' : str;
  }
  var parts = str.split(/[/-]/);
  if (parts.length === 3) {
    var p0 = parseInt(parts[0], 10);
    var p1 = parseInt(parts[1], 10);
    var p2 = parseInt(parts[2], 10);
    if (parts[0].length === 4) {
      var dt = new Date(p0, p1 - 1, p2);
      if (!isNaN(dt.getTime())) {
        return p0 + '-' + ('0' + p1).slice(-2) + '-' + ('0' + p2).slice(-2);
      }
    } else if (parts[2].length === 4) {
      var day = p0;
      var month = p1;
      var year = p2;
      if (p0 > 12) {
        day = p0;
        month = p1;
      } else if (p1 > 12) {
        day = p1;
        month = p0;
      }
      var dt = new Date(year, month - 1, day);
      if (!isNaN(dt.getTime())) {
        return year + '-' + ('0' + month).slice(-2) + '-' + ('0' + day).slice(-2);
      }
    }
  }
  var parsed = new Date(str);
  if (!isNaN(parsed.getTime())) {
    var y = parsed.getFullYear();
    var m = ('0' + (parsed.getMonth() + 1)).slice(-2);
    var d = ('0' + parsed.getDate()).slice(-2);
    return y + '-' + m + '-' + d;
  }
  return '';
}

function warehouseVoucherNormalizePayload_(actor, payload) {
  if (!payload || typeof payload !== 'object') throw new Error('VALIDATION: Thiếu dữ liệu chứng từ.');
  var type = warehouseVoucherType_(payload.action || payload.type);
  if (!type) throw new Error('VALIDATION: Loại chứng từ kho không được hỗ trợ.');
  var source = warehouseResolveAuthorizedWarehouse_(
    actor,
    payload.sourceWarehouse || payload.warehouse || payload.branch || actor.store
  );
  var destination = null;
  if (String(payload.warehouseProfile || '').trim().toUpperCase() === 'FESTIVE' && !source.isFestive) {
    throw new Error('FORBIDDEN: Chứng từ Festive phải thuộc một kho Festive đã được cấp quyền.');
  }
  if (type === 'TRANSFER') {
    destination = warehouseResolveAuthorizedWarehouse_(actor, payload.destinationWarehouse);
    if (source.code === destination.code) throw new Error('VALIDATION: Kho đi và kho nhận phải khác nhau.');
    if (String(payload.warehouseProfile || '').trim().toUpperCase() === 'FESTIVE' && !destination.isFestive) {
      throw new Error('FORBIDDEN: Kho nhận phải là kho Festive đã được cấp quyền.');
    }
  }
  var voucherNumber = String(payload.voucherNumber || '').trim();
  if (!/^[A-Za-z0-9_-]{3,50}$/.test(voucherNumber)) {
    throw new Error('VALIDATION: Mã chứng từ không hợp lệ.');
  }
  var rawDate = payload.date || payload.voucherDate || '';
  var voucherDate = warehouseNormalizeDateString_(rawDate);
  if (!voucherDate) {
    throw new Error('VALIDATION: Ngày chứng từ không hợp lệ.');
  }
  var validStatuses = ['DRAFT', 'CONFIRMED', 'SHIPPED', 'RECEIVED', 'POSTED', 'COMPLETED', 'CANCELLED', 'RETURNED', 'PENDING_APPROVAL'];
  var reqStatus = String(payload.status || 'DRAFT').toUpperCase().trim();
  var normalizedStatus = validStatuses.includes(reqStatus) ? reqStatus : 'DRAFT';
  var normalizedLines = warehouseVoucherNormalizeLines_(type, payload.items);
  warehouseValidateLinesVendorMatch_(type, payload.partnerCode, payload.partnerName || payload.partner, normalizedLines);
  return {
    voucherNumber: voucherNumber,
    type: type,
    sourceBranch: source.code,
    destinationBranch: destination ? destination.code : '',
    voucherDate: voucherDate,
    partner: String(payload.partner || payload.buyer || '').trim(),
    reason: String(payload.reason || payload.note || '').trim(),
    status: normalizedStatus,
    lines: normalizedLines
  };
}

function warehouseVoucherPayloadHash_(id, expectedVersion, normalized) {
  return purchaseHash_(JSON.stringify({
    id: String(id || ''),
    expectedVersion: expectedVersion,
    voucher: {
      voucherNumber: normalized.voucherNumber,
      type: normalized.type,
      sourceBranch: normalized.sourceBranch,
      destinationBranch: normalized.destinationBranch,
      voucherDate: normalized.voucherDate,
      partner: normalized.partner,
      reason: normalized.reason,
      lines: normalized.lines.map(function(line) {
        return {
          code: line.code,
          name: line.name,
          unit: line.unit,
          quantity: line.quantity,
          price: line.price,
          note: line.note,
          ledgerAction: line.ledgerAction
        };
      })
    }
  }));
}

function warehouseVoucherHeaderMatchesNormalized_(record, normalized) {
  return String(record.VoucherNumber) === normalized.voucherNumber &&
    String(record.Type) === normalized.type &&
    String(record.SourceBranch) === normalized.sourceBranch &&
    String(record.DestinationBranch) === normalized.destinationBranch &&
    warehouseNormalizeDateString_(record.VoucherDate) === normalized.voucherDate &&
    String(record.Partner || '') === normalized.partner &&
    String(record.Reason || '') === normalized.reason;
}

function warehouseVoucherLinesMatchNormalized_(sheets, recordId, version, normalized) {
  var lines = warehouseVoucherLineRecords_(sheets, recordId, version);
  if (lines.length !== normalized.lines.length) return false;
  return normalized.lines.every(function(expected, index) {
    var actual = lines[index];
    return actual && actual.code === expected.code &&
      actual.name === expected.name &&
      actual.unit === expected.unit &&
      Number(actual.quantity) === Number(expected.quantity) &&
      Number(actual.price) === Number(expected.price) &&
      String(actual.note || '') === String(expected.note || '') &&
      String(actual.ledgerAction || '') === String(expected.ledgerAction || '');
  });
}

function warehouseVoucherEnsureDraftAudit_(sheets, actor, record, action, fromStatus) {
  var exists = warehouseVoucherRows_(sheets.audit, 'audit').some(function(entry) {
    return String(entry.VoucherId) === String(record.Id) &&
      String(entry.Action) === action &&
      String(entry.Actor) === actor.username &&
      (action === 'CREATE_DRAFT' ||
        String(entry.DetailJson || '').indexOf('"version":' + Number(record.Version)) !== -1);
  });
  if (!exists) {
    warehouseVoucherAudit_(sheets, actor, record, action, fromStatus || '', 'DRAFT', '', {
      version: Number(record.Version),
      recovered: true
    });
  }
}

function warehouseVoucherOperationKey_(key) {
  var value = String(key || '').trim();
  if (!/^[a-f0-9-]{32,64}$/i.test(value)) {
    throw new Error('IDEMPOTENCY_REQUIRED: Thiếu mã chống gửi trùng hợp lệ.');
  }
  return value;
}

function warehouseVoucherBeginOperation_(sheets, actor, key, type, requestHash, voucherId) {
  var rows = warehouseVoucherRows_(sheets.operations, 'operations');
  var existing = rows.find(function(row) {
    return String(row.Actor) === actor.username && String(row.IdempotencyKey) === key;
  });
  if (existing) {
    if (String(existing.OperationType) !== type || String(existing.RequestHash) !== requestHash) {
      throw new Error('IDEMPOTENCY_CONFLICT: Mã chống gửi trùng đã được dùng cho yêu cầu khác.');
    }
    return { record: existing, duplicate: true };
  }
  var operation = {
    SchemaVersion: WAREHOUSE_VOUCHER_SCHEMA_VERSION_,
    OperationId: Utilities.getUuid(),
    Actor: actor.username,
    IdempotencyKey: key,
    OperationType: type,
    RequestHash: requestHash,
    VoucherId: voucherId || '',
    ExpectedLedgerLineIds: '',
    State: 'PROCESSING',
    ResultJson: '',
    CreatedAt: new Date(),
    CompletedAt: '',
    Error: ''
  };
  operation._row = warehouseVoucherAppendRecord_(sheets.operations, 'operations', operation);
  return { record: operation, duplicate: false };
}

function warehouseVoucherCompleteOperation_(sheets, operation, result) {
  operation.State = 'COMPLETED';
  var serialized = JSON.stringify(result);
  if (serialized.length > 48000 && result.data && Array.isArray(result.data.items)) {
    // The header is a snapshot. Its immutable line version can also be replayed after later edits.
    var header = Object.assign({}, result.data);
    delete header.items;
    serialized = JSON.stringify({
      lineVersion: warehouseVoucherMaxLineVersion_(sheets, header.id),
      result: Object.assign({}, result, { data: header })
    });
  }
  operation.ResultJson = serialized;
  operation.CompletedAt = new Date();
  operation.Error = '';
  warehouseVoucherWriteRecord_(sheets.operations, 'operations', operation);
}

function warehouseVoucherFinishOperation_(sheets, operation, result) {
  warehouseVoucherCompleteOperation_(sheets, operation, result);
  return result;
}

function warehouseVoucherSetOperationState_(sheets, operation, state, message) {
  operation.State = state;
  operation.Error = String(message || '').slice(0, 500);
  warehouseVoucherWriteRecord_(sheets.operations, 'operations', operation);
}

function warehouseVoucherReplayResult_(operation, sheets) {
  if (String(operation.State) === 'COMPLETED' && operation.ResultJson) {
    var stored = JSON.parse(String(operation.ResultJson));
    if (stored.lineVersion && stored.result) {
      stored.result.data.items = warehouseVoucherLineRecords_(sheets, stored.result.data.id, stored.lineVersion);
      return stored.result;
    }
    return stored;
  }
  return null;
}

function warehouseVoucherRequireOperationAccess_(actor, sheets, operation, fallbackVoucherId) {
  var voucherId = String(operation && operation.VoucherId || fallbackVoucherId || '');
  if (!voucherId) return;
  var voucher = warehouseVoucherFind_(sheets, voucherId);
  if (!voucher) {
    if (String(operation.State) === 'COMPLETED') {
      throw new Error('NOT_FOUND: Không tìm thấy chứng từ kho của thao tác đã lưu.');
    }
    return;
  }
  warehouseVoucherRequireBranchAccess_(actor, voucher);
}

function warehouseVoucherAudit_(sheets, actor, voucher, action, fromStatus, toStatus, reason, detail) {
  var branch = String(voucher.SourceBranch || '');
  warehouseVoucherAppendRecord_(sheets.audit, 'audit', {
    SchemaVersion: WAREHOUSE_VOUCHER_SCHEMA_VERSION_,
    EventId: Utilities.getUuid(),
    VoucherId: String(voucher.Id),
    Actor: actor.username,
    Branch: branch,
    Action: action,
    FromStatus: fromStatus || '',
    ToStatus: toStatus || '',
    Timestamp: new Date(),
    Reason: String(reason || ''),
    DetailJson: JSON.stringify(detail || {})
  });
}

function warehouseVoucherRecordToObject_(record, sheets, preloadedLines) {
  var lines = [];
  if (Array.isArray(preloadedLines)) {
    var targetVersion = preloadedLines.reduce(function(maximum, line) {
      return Math.max(maximum, Number(line.Version) || 0);
    }, 0);
    lines = preloadedLines.filter(function(line) {
      return Number(line.Version) === Number(targetVersion);
    }).map(function(line) {
      return {
        lineId: String(line.LineId),
        code: String(line.Code),
        name: String(line.Name),
        unit: String(line.Unit),
        quantity: Number(line.Quantity) || 0,
        price: Number(line.Price) || 0,
        note: String(line.Note || ''),
        ledgerAction: String(line.LedgerAction || ''),
        snapshotQty: line.SnapshotQty === '' ? null : Number(line.SnapshotQty),
        actualQty: line.ActualQty === '' ? null : Number(line.ActualQty),
        variance: line.Variance === '' ? null : Number(line.Variance)
      };
    });
  } else {
    lines = warehouseVoucherLineRecords_(sheets, record.Id);
  }
  var totalQuantity = lines.reduce(function(total, line) { return total + Number(line.quantity || 0); }, 0);
  var amount = lines.reduce(function(total, line) {
    return total + Number(line.quantity || 0) * Number(line.price || 0);
  }, 0);
  var typeMap = { IMPORT: 'PNK', EXPORT: 'PXK', TRANSFER: 'PCK', RETURN: 'PRT', ADJUSTMENT: 'DC', STOCKTAKE: 'STK', MOVEMENT_JOURNAL: 'MJ', MJ: 'MJ' };
  var rawType = String(record.Type || '').toUpperCase();
  var normalizedType = typeMap[rawType] || rawType;
  var voucherDate = record.VoucherDate instanceof Date
    ? warehouseNormalizeDateString_(record.VoucherDate)
    : String(record.VoucherDate || '');
  return {
    id: String(record.Id),
    voucherNumber: String(record.VoucherNumber),
    code: String(record.VoucherNumber),
    action: rawType,
    type: normalizedType,
    date: voucherDate,
    postingDate: voucherDate,
    partner: String(record.Partner || ''),
    warehouse: String(record.SourceBranch || ''),
    sourceWarehouse: String(record.SourceBranch || ''),
    destWarehouse: String(record.DestinationBranch || ''),
    reason: String(record.Reason || ''),
    status: String(record.Status || ''),
    workflowStatus: String(record.Status || ''),
    version: Number(record.Version),
    createdBy: String(record.CreatedBy || ''),
    approvedBy: String(record.ApprovedBy || ''),
    reversedFromVoucherId: String(record.ReversedFromVoucherId || ''),
    recoveryError: String(record.RecoveryError || ''),
    readOnlyLegacy: false,
    industryProfile: '',
    items: lines,
    itemsCount: lines.length,
    totalQuantity: totalQuantity,
    grandTotal: amount
  };
}

function warehouseVoucherFind_(sheets, voucherId) {
  return warehouseVoucherRows_(sheets.vouchers, 'vouchers').find(function(record) {
    return String(record.Id) === String(voucherId);
  }) || null;
}

function warehouseVoucherGetById(token, voucherId) {
  try {
    var actor = purchaseRequireActor_(token);
    var sheets = warehouseVoucherRequiredSheets_();
    var record = warehouseVoucherFind_(sheets, voucherId);
    if (!record) return purchaseResult_(false, 'NOT_FOUND', 'Không tìm thấy chứng từ kho.');
    warehouseVoucherRequireBranchAccess_(actor, record);
    return purchaseResult_(true, 'OK', 'Đã tải chứng từ kho.', warehouseVoucherRecordToObject_(record, sheets));
  } catch (error) {
    return warehouseVoucherErrorResult_(error, 'READ_FAILED');
  }
}

function warehouseVoucherHasNumber_(sheets, voucherNumber, exceptId) {
  if (warehouseVoucherRows_(sheets.vouchers, 'vouchers').some(function(record) {
    return String(record.VoucherNumber).toLowerCase() === voucherNumber.toLowerCase() &&
      String(record.Id) !== String(exceptId || '');
  })) return true;
  var logs = warehouseLedgerSheetsForScope_(getPurchaseSpreadsheet_(), 'ALL');
  return logs.some(function(log) {
    if (log.getLastRow() < 2) return false;
    return log.getRange(2, 1, log.getLastRow() - 1, 16).getValues().some(function(row) {
      return String(row[9] || '').indexOf('[' + voucherNumber + ']') !== -1;
    });
  });
}

function warehouseVoucherCreateRecord_(sheets, actor, normalized, recordId, version, status) {
  var now = new Date();
  var record = {
    SchemaVersion: WAREHOUSE_VOUCHER_SCHEMA_VERSION_,
    Id: recordId,
    VoucherNumber: normalized.voucherNumber,
    Type: normalized.type,
    SourceBranch: normalized.sourceBranch,
    DestinationBranch: normalized.destinationBranch,
    VoucherDate: normalized.voucherDate,
    Partner: normalized.partner,
    Reason: normalized.reason,
    Status: status || 'DRAFT',
    Version: version || 1,
    CreatedBy: actor.username,
    CreatedAt: now,
    UpdatedBy: actor.username,
    UpdatedAt: now,
    SubmittedBy: '',
    SubmittedAt: '',
    ApprovedBy: '',
    ApprovedAt: '',
    ReturnedBy: '',
    ReturnedAt: '',
    ReturnReason: '',
    CancelledBy: '',
    CancelledAt: '',
    ReversedFromVoucherId: '',
    CurrentPostingOperationId: '',
    RecoveryError: ''
  };
  record._row = warehouseVoucherAppendRecord_(sheets.vouchers, 'vouchers', record);
  warehouseVoucherWriteLines_(sheets, recordId, record.Version, normalized.lines);
  warehouseVoucherAudit_(sheets, actor, record, 'CREATE_DRAFT', '', record.Status, '', { type: record.Type });
  return record;
}

function warehouseSaveVoucher(token, request) {
  var lock = LockService.getScriptLock();
  var acquired = false;
  var sheets = null;
  var operation = null;
  var mutationStarted = false;
  try {
    var actor = purchaseRequireActor_(token);
    var key = warehouseVoucherOperationKey_(request && request.idempotencyKey);
    var payload = request && (request.voucher || request);
    if (!payload) throw new Error('VALIDATION: Thiếu dữ liệu chứng từ.');
    var existingId = String(request && request.id || payload.id || '');
    var expectedVersion = request.expectedVersion !== undefined ? request.expectedVersion : payload.expectedVersion;
    var normalized = warehouseVoucherNormalizePayload_(actor, payload);
    sheets = warehouseVoucherRequiredSheets_();
    var requestHash = warehouseVoucherPayloadHash_(existingId, expectedVersion, normalized);
    lock.waitLock(10000);
    acquired = true;
    operation = warehouseVoucherBeginOperation_(sheets, actor, key, 'SAVE_DRAFT', requestHash, existingId);
    if (operation.duplicate) {
      warehouseVoucherRequireOperationAccess_(actor, sheets, operation, existingId);
      var replay = warehouseVoucherReplayResult_(operation.record, sheets);
      if (replay) return replay;
      var interruptedId = String(operation.record.VoucherId || existingId || '');
      var interrupted = interruptedId ? warehouseVoucherFind_(sheets, interruptedId) : null;
      if (interrupted && String(interrupted.Status) === 'DRAFT' &&
          warehouseVoucherHeaderMatchesNormalized_(interrupted, normalized)) {
        warehouseVoucherRequireBranchAccess_(actor, interrupted);
        if (warehouseVoucherLinesMatchNormalized_(sheets, interrupted.Id, interrupted.Version, normalized)) {
          warehouseVoucherEnsureDraftAudit_(sheets, actor, interrupted,
            existingId ? 'UPDATE_DRAFT' : 'CREATE_DRAFT', existingId ? 'RETURNED' : '');
          var recoveredDraft = purchaseResult_(true, 'OK', 'Đã phục hồi bản nháp chứng từ kho.', warehouseVoucherRecordToObject_(interrupted, sheets));
          return warehouseVoucherFinishOperation_(sheets, operation.record, recoveredDraft);
        }
        if (!existingId || Number(interrupted.Version) === Number(expectedVersion) + 1) {
          operation.duplicate = false;
          mutationStarted = true;
          interrupted.Version = Math.max(
            Number(interrupted.Version) || 0,
            warehouseVoucherMaxLineVersion_(sheets, interrupted.Id)
          ) + 1;
          interrupted.Partner = normalized.partner;
          interrupted.Reason = normalized.reason;
          interrupted.VoucherDate = normalized.voucherDate;
          interrupted.Status = 'DRAFT';
          interrupted.UpdatedBy = actor.username;
          interrupted.UpdatedAt = new Date();
          interrupted.ReturnReason = '';
          warehouseVoucherWriteLines_(sheets, interrupted.Id, interrupted.Version, normalized.lines);
          warehouseVoucherWriteRecord_(sheets.vouchers, 'vouchers', interrupted);
          warehouseVoucherEnsureDraftAudit_(sheets, actor, interrupted,
            existingId ? 'UPDATE_DRAFT' : 'CREATE_DRAFT', existingId ? 'RETURNED' : '');
          var repairedDraft = purchaseResult_(true, 'OK', 'Đã phục hồi bản nháp chứng từ kho.', warehouseVoucherRecordToObject_(interrupted, sheets));
          return warehouseVoucherFinishOperation_(sheets, operation.record, repairedDraft);
        }
      } else if (existingId && interrupted &&
          ['DRAFT', 'RETURNED'].includes(String(interrupted.Status)) &&
          Number(interrupted.Version) === Number(expectedVersion)) {
        operation.duplicate = false;
      } else if (!interrupted) {
        operation.duplicate = false;
      } else {
        return purchaseResult_(false, 'RECOVERY_REQUIRED', 'Lưu nháp đang dở dang; cần quản trị viên đối soát trước khi tiếp tục.');
      }
    }
    var record;
    var oldStatus = '';
    if (existingId) {
      record = warehouseVoucherFind_(sheets, existingId);
      if (!record) return warehouseVoucherFinishOperation_(sheets, operation.record, purchaseResult_(false, 'NOT_FOUND', 'Không tìm thấy bản nháp cần cập nhật.'));
      warehouseVoucherRequireBranchAccess_(actor, record);
      var editableStatuses = ['DRAFT', 'RETURNED', 'CONFIRMED', 'SHIPPED', 'RECEIVED'];
      if (!editableStatuses.includes(String(record.Status)) && !warehouseVoucherIsManager_(actor)) {
        return warehouseVoucherFinishOperation_(sheets, operation.record, purchaseResult_(false, 'INVALID_STATE', 'Chỉ bản nháp, phiếu chưa hoàn tất hoặc quản lý mới được sửa phiếu.'));
      }
      if (record.ReversedFromVoucherId) {
        return warehouseVoucherFinishOperation_(sheets, operation.record, purchaseResult_(false, 'INVALID_STATE', 'Không chỉnh sửa nội dung phiếu đảo; hãy hủy và tạo lại phiếu đảo nếu cần.'));
      }
      if (String(record.CreatedBy) !== actor.username && !warehouseVoucherIsManager_(actor)) {
        return warehouseVoucherFinishOperation_(sheets, operation.record, purchaseResult_(false, 'FORBIDDEN', 'Chỉ người lập hoặc quản lý có quyền mới được sửa phiếu.'));
      }
      if (Number(expectedVersion) !== Number(record.Version)) {
        return warehouseVoucherFinishOperation_(sheets, operation.record, purchaseResult_(false, 'VERSION_CONFLICT', 'Chứng từ đã được cập nhật. Hãy tải lại trước khi sửa.'));
      }
      if (normalized.voucherNumber !== String(record.VoucherNumber) ||
          normalized.type !== String(record.Type) ||
          normalized.sourceBranch !== String(record.SourceBranch) ||
          normalized.destinationBranch !== String(record.DestinationBranch)) {
        return warehouseVoucherFinishOperation_(sheets, operation.record, purchaseResult_(false, 'IMMUTABLE_HEADER', 'Không được đổi số phiếu, loại phiếu hoặc kho sau khi tạo.'));
      }
      if (warehouseVoucherHasNumber_(sheets, normalized.voucherNumber, existingId)) {
        return warehouseVoucherFinishOperation_(sheets, operation.record, purchaseResult_(false, 'DUPLICATE_VOUCHER', 'Số chứng từ đã tồn tại.'));
      }
      oldStatus = String(record.Status);
      mutationStarted = true;
      record.Version = Number(record.Version) + 1;
      record.Version = Math.max(
        Number(record.Version) || 0,
        warehouseVoucherMaxLineVersion_(sheets, record.Id) + 1
      );
      record.Partner = normalized.partner;
      record.Reason = normalized.reason;
      record.VoucherDate = normalized.voucherDate;
      record.Status = normalized.status || record.Status || 'DRAFT';
      record.UpdatedBy = actor.username;
      record.UpdatedAt = new Date();
      record.ReturnReason = '';
      warehouseVoucherWriteLines_(sheets, record.Id, record.Version, normalized.lines);
      warehouseVoucherWriteRecord_(sheets.vouchers, 'vouchers', record);
      warehouseVoucherAudit_(sheets, actor, record, 'UPDATE_VOUCHER', oldStatus, record.Status, '', { version: record.Version });
    } else {
      if (warehouseVoucherHasNumber_(sheets, normalized.voucherNumber, '')) {
        return warehouseVoucherFinishOperation_(sheets, operation.record, purchaseResult_(false, 'DUPLICATE_VOUCHER', 'Số chứng từ đã tồn tại.'));
      }
      mutationStarted = true;
      var recordId = String(operation.record.VoucherId || Utilities.getUuid());
      operation.record.VoucherId = recordId;
      operation.record.ExpectedLedgerLineIds = warehouseVoucherLineIntent_(normalized.lines.map(function(line) { return line.lineId; }));
      warehouseVoucherWriteRecord_(sheets.operations, 'operations', operation.record);
      record = warehouseVoucherCreateRecord_(sheets, actor, normalized, recordId, 1, 'DRAFT');
      operation.record.VoucherId = record.Id;
    }
    var result = purchaseResult_(true, 'OK', 'Đã lưu bản nháp chứng từ kho.', warehouseVoucherRecordToObject_(record, sheets));
    return warehouseVoucherFinishOperation_(sheets, operation.record, result);
  } catch (error) {
    if (operation && !operation.duplicate && sheets) {
      try {
        if (mutationStarted) warehouseVoucherSetOperationState_(sheets, operation.record, 'RECOVERY_REQUIRED', error.message || error);
        else warehouseVoucherCompleteOperation_(sheets, operation.record, warehouseVoucherErrorResult_(error, 'SAVE_FAILED'));
      } catch (stateError) {
        Logger.log('warehouseSaveVoucher recovery marker failed: ' + String(stateError && stateError.message || stateError));
      }
    }
    if (mutationStarted) return purchaseResult_(false, 'RECOVERY_REQUIRED', 'Lưu chứng từ bị gián đoạn; hãy thử lại cùng yêu cầu để đối soát.');
    return warehouseVoucherErrorResult_(error, 'SAVE_FAILED');
  } finally {
    if (acquired) lock.releaseLock();
  }
}

function warehouseVoucherStartStockTake(token, request) {
  var lock = LockService.getScriptLock();
  var acquired = false;
  var sheets = null;
  var operation = null;
  var mutationStarted = false;
  try {
    var actor = purchaseRequireActor_(token);
    var key = warehouseVoucherOperationKey_(request && request.idempotencyKey);
    var branch = warehouseResolveAuthorizedWarehouse_(actor, request && request.branch || actor.store);
    var date = String(request && request.date || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(new Date(date).getTime())) {
      throw new Error('VALIDATION: Ngày kiểm kê không hợp lệ.');
    }
    sheets = warehouseVoucherRequiredSheets_();
    var requestHash = purchaseHash_(JSON.stringify({ branch: branch.code, date: date }));
    lock.waitLock(15000);
    acquired = true;
    operation = warehouseVoucherBeginOperation_(sheets, actor, key, 'START_STOCKTAKE', requestHash, '');
    if (operation.duplicate) {
      warehouseVoucherRequireOperationAccess_(actor, sheets, operation, '');
      var replay = warehouseVoucherReplayResult_(operation.record, sheets);
      if (replay) return replay;
      var interruptedId = String(operation.record.VoucherId || '');
      var interrupted = interruptedId ? warehouseVoucherFind_(sheets, interruptedId) : null;
      var interruptedLines = interrupted
        ? warehouseVoucherLineRecords_(sheets, interrupted.Id, interrupted.Version)
        : [];
      var actualLineIds = interruptedLines.map(function(line) { return line.lineId; });
      if (interrupted && String(interrupted.Type) === 'STOCKTAKE' &&
          String(interrupted.CreatedBy) === actor.username &&
          actualLineIds.length && operation.record.ExpectedLedgerLineIds === warehouseVoucherLineIntent_(actualLineIds)) {
        var recoveredSnapshot = purchaseResult_(true, 'OK', 'Đã phục hồi snapshot kiểm kê đã tạo.', warehouseVoucherRecordToObject_(interrupted, sheets));
        return warehouseVoucherFinishOperation_(sheets, operation.record, recoveredSnapshot);
      }
      return purchaseResult_(false, 'RECOVERY_REQUIRED', 'Tạo snapshot kiểm kê đang dở dang; cần đối soát.');
    }
    var stock = getInventoryForStockTake(token, branch.code);
    if (!Array.isArray(stock) || !stock.length || stock.length > WAREHOUSE_BULK_LINE_LIMIT_) {
      return warehouseVoucherFinishOperation_(sheets, operation.record, purchaseResult_(false, 'VALIDATION', 'Kho không có mặt hàng để kiểm hoặc vượt giới hạn ' + WAREHOUSE_BULK_LINE_LIMIT_ + ' dòng.'));
    }
    var seen = {};
    var lines = stock.map(function(item) {
      var code = String(item.code || '').trim();
      var snapshot = Number(item.realQty);
      if (!code || !isFinite(snapshot) || seen[code.toUpperCase()]) {
        throw new Error('SCHEMA_MISMATCH: Dữ liệu tồn kho có mã trùng hoặc số lượng không hợp lệ.');
      }
      seen[code.toUpperCase()] = true;
      return {
        lineId: Utilities.getUuid(),
        code: code,
        name: String(item.name || ''),
        unit: String(item.unit || ''),
        quantity: 0,
        price: 0,
        note: '',
        ledgerAction: '',
        snapshotQty: snapshot,
        actualQty: null,
        variance: null
      };
    });
    var normalized = {
      voucherNumber: 'STK-' + Utilities.getUuid().replace(/-/g, '').substring(0, 20).toUpperCase(),
      type: 'STOCKTAKE',
      sourceBranch: branch.code,
      destinationBranch: '',
      voucherDate: date,
      partner: '',
      reason: 'Kiểm kê kho',
      lines: lines
    };
    mutationStarted = true;
    var recordId = Utilities.getUuid();
    operation.record.VoucherId = recordId;
    operation.record.ExpectedLedgerLineIds = warehouseVoucherLineIntent_(lines.map(function(line) { return line.lineId; }));
    warehouseVoucherWriteRecord_(sheets.operations, 'operations', operation.record);
    var record = warehouseVoucherCreateRecord_(sheets, actor, normalized, recordId, 1, 'DRAFT');
    operation.record.VoucherId = record.Id;
    var result = purchaseResult_(true, 'OK', 'Đã chụp snapshot tồn kho và tạo phiếu kiểm kê.', warehouseVoucherRecordToObject_(record, sheets));
    return warehouseVoucherFinishOperation_(sheets, operation.record, result);
  } catch (error) {
    if (operation && !operation.duplicate && sheets) {
      try {
        if (mutationStarted) warehouseVoucherSetOperationState_(sheets, operation.record, 'RECOVERY_REQUIRED', error.message || error);
        else warehouseVoucherCompleteOperation_(sheets, operation.record, warehouseVoucherErrorResult_(error, 'STOCKTAKE_FAILED'));
      } catch (stateError) {
        Logger.log('warehouseVoucherStartStockTake recovery marker failed: ' + String(stateError && stateError.message || stateError));
      }
    }
    if (mutationStarted) return purchaseResult_(false, 'RECOVERY_REQUIRED', 'Tạo snapshot bị gián đoạn; hãy thử lại cùng yêu cầu để đối soát.');
    return warehouseVoucherErrorResult_(error, 'STOCKTAKE_FAILED');
  } finally {
    if (acquired) lock.releaseLock();
  }
}

function createFestiveHamperAssemblyVoucher(token, festiveWarehouse, parentCode, assembleQuantity) {
  try {
    var actor = purchaseRequireActor_(token);
    var warehouse = warehouseResolveAuthorizedFestiveWarehouse_(actor, festiveWarehouse);
    var parent = String(parentCode || '').trim();
    var quantity = Number(assembleQuantity);
    if (!parent || !isFinite(quantity) || quantity <= 0 || Math.floor(quantity) !== quantity) {
      throw new Error('VALIDATION: Mã giỏ quà hoặc số lượng đóng gói không hợp lệ.');
    }
    var bom = getFestiveBOMList(token, warehouse.code).filter(function(line) {
      return String(line.parent || '').trim() === parent;
    });
    if (!bom.length) throw new Error('BOM_NOT_FOUND: Kho Festive chưa có định mức cho mã giỏ quà này.');
    var stock = getSimpleInventoryFromLog(token, warehouse.code);
    var stockByCode = {};
    stock.forEach(function(item) { stockByCode[String(item.code || '').trim().toUpperCase()] = Number(item.qty) || 0; });
    var deltas = {};
    bom.forEach(function(line) {
      var child = String(line.child || '').trim();
      var perKit = Number(line.qty);
      if (!child || !isFinite(perKit) || perKit <= 0) {
        throw new Error('SCHEMA_MISMATCH: Định mức BOM Festive có mã hoặc số lượng không hợp lệ.');
      }
      var key = child.toUpperCase();
      deltas[key] = (deltas[key] || 0) - perKit * quantity;
      if ((stockByCode[key] || 0) < perKit * quantity) {
        throw new Error('INSUFFICIENT_STOCK: Không đủ tồn kho Festive cho nguyên liệu ' + child + '.');
      }
    });
    var parentKey = parent.toUpperCase();
    deltas[parentKey] = (deltas[parentKey] || 0) + quantity;
    var items = Object.keys(deltas).map(function(code) {
      var itemCode = code;
      var known = stock.find(function(entry) {
        return String(entry.code || '').trim().toUpperCase() === code;
      });
      if (code === parentKey) itemCode = parent;
      return {
        code: itemCode,
        name: known ? String(known.name || itemCode) : itemCode,
        unit: known ? String(known.unit || 'Cái') : 'Cái',
        delta: deltas[code],
        price: 0
      };
    }).filter(function(item) { return Number(item.delta) !== 0; });
    if (!items.length) throw new Error('VALIDATION: Định mức không tạo phát sinh tồn kho.');
    var whTz = typeof getSystemTimeZone_ === 'function' ? getSystemTimeZone_() : ((typeof Session !== 'undefined' && Session && typeof Session.getScriptTimeZone === 'function' && Session.getScriptTimeZone()) || 'UTC');
    var date = Utilities.formatDate(new Date(), whTz, 'yyyy-MM-dd');
    var saved = warehouseSaveVoucher(token, {
      voucher: {
        action: 'ADJUSTMENT',
        voucherNumber: 'ASM-' + Utilities.getUuid().replace(/-/g, '').substring(0, 20).toUpperCase(),
        date: date,
        sourceWarehouse: warehouse.code,
        warehouseProfile: 'FESTIVE',
        reason: 'Đóng gói giỏ quà ' + parent + ' x' + quantity,
        status: 'DRAFT',
        items: items
      },
      idempotencyKey: Utilities.getUuid()
    });
    if (!saved || !saved.success || !saved.data) return saved;
    return warehouseVoucherTransition(token, {
      voucherId: saved.data.id,
      expectedVersion: saved.data.version,
      action: 'SUBMIT',
      idempotencyKey: Utilities.getUuid()
    });
  } catch (error) {
    return warehouseVoucherErrorResult_(error, 'FESTIVE_ASSEMBLY_FAILED');
  }
}

function warehouseVoucherSubmitStockTake(token, request) {
  var lock = LockService.getScriptLock();
  var acquired = false;
  var sheets = null;
  var operation = null;
  var mutationStarted = false;
  try {
    var actor = purchaseRequireActor_(token);
    var key = warehouseVoucherOperationKey_(request && request.idempotencyKey);
    var voucherId = String(request && request.voucherId || '');
    var items = request && request.items;
    if (!voucherId || !Array.isArray(items) || !items.length) {
      throw new Error('VALIDATION: Thiếu mã phiếu hoặc số đếm kiểm kê.');
    }
    var requestHash = purchaseHash_(JSON.stringify({
      voucherId: voucherId,
      expectedVersion: request.expectedVersion,
      items: items
    }));
    sheets = warehouseVoucherRequiredSheets_();
    lock.waitLock(10000);
    acquired = true;
    operation = warehouseVoucherBeginOperation_(sheets, actor, key, 'SUBMIT_STOCKTAKE', requestHash, voucherId);
    if (operation.duplicate) {
      warehouseVoucherRequireOperationAccess_(actor, sheets, operation, voucherId);
      var replay = warehouseVoucherReplayResult_(operation.record, sheets);
      if (replay) return replay;
      var interrupted = warehouseVoucherFind_(sheets, voucherId);
      if (interrupted && String(interrupted.Type) === 'STOCKTAKE' &&
          ['DRAFT', 'RETURNED'].includes(String(interrupted.Status)) &&
          String(interrupted.CreatedBy) === actor.username &&
          Number(request.expectedVersion) === Number(interrupted.Version)) {
        operation.duplicate = false;
      } else if (interrupted && String(interrupted.Type) === 'STOCKTAKE' &&
          String(interrupted.Status) === 'PENDING_APPROVAL' &&
          String(interrupted.SubmittedBy) === actor.username) {
        operation.duplicate = false;
        var baseLines = warehouseVoucherLineRecords_(sheets, voucherId, Number(request.expectedVersion));
        if (!baseLines.length) {
          return purchaseResult_(false, 'RECOVERY_REQUIRED', 'Không tìm thấy snapshot gốc để phục hồi phiếu kiểm kê.');
        }
        var repairedLines = warehouseVoucherApplyStockTakeCounts_(baseLines, items);
        var latestLines = warehouseVoucherLineRecords_(sheets, voucherId, Number(interrupted.Version));
        var linesMatch = latestLines.length === repairedLines.length && repairedLines.every(function(line) {
          var latest = latestLines.find(function(candidate) { return candidate.lineId === line.lineId; });
          return latest && Number(latest.actualQty) === Number(line.actualQty) &&
            Number(latest.variance) === Number(line.variance) &&
            Number(latest.quantity) === Number(line.quantity) &&
            String(latest.note || '') === String(line.note || '');
        });
        if (!linesMatch) {
          interrupted.Version = Math.max(
            Number(interrupted.Version) || 0,
            warehouseVoucherMaxLineVersion_(sheets, voucherId)
          ) + 1;
          interrupted.UpdatedBy = actor.username;
          interrupted.UpdatedAt = new Date();
          warehouseVoucherWriteLines_(sheets, voucherId, interrupted.Version, repairedLines);
          warehouseVoucherWriteRecord_(sheets.vouchers, 'vouchers', interrupted);
        }
        var auditExists = warehouseVoucherRows_(sheets.audit, 'audit').some(function(entry) {
          return String(entry.VoucherId) === voucherId &&
            String(entry.Action) === 'SUBMIT_STOCKTAKE' &&
            String(entry.ToStatus) === 'PENDING_APPROVAL' &&
            String(entry.Actor) === actor.username;
        });
        if (!auditExists) {
          warehouseVoucherAudit_(sheets, actor, interrupted, 'SUBMIT_STOCKTAKE', 'DRAFT', 'PENDING_APPROVAL', '', {
            countedLines: items.length,
            recovered: true
          });
        }
        var recoveredSubmission = purchaseResult_(true, 'OK', 'Đã phục hồi phiếu kiểm kê đang chờ duyệt.', warehouseVoucherRecordToObject_(interrupted, sheets));
        return warehouseVoucherFinishOperation_(sheets, operation.record, recoveredSubmission);
      } else {
        return purchaseResult_(false, 'RECOVERY_REQUIRED', 'Gửi kiểm kê đang dở dang; cần đối soát.');
      }
    }
    var record = warehouseVoucherFind_(sheets, voucherId);
    if (!record) return warehouseVoucherFinishOperation_(sheets, operation.record, purchaseResult_(false, 'NOT_FOUND', 'Không tìm thấy phiếu kiểm kê.'));
    warehouseVoucherRequireBranchAccess_(actor, record);
    if (String(record.Type) !== 'STOCKTAKE' || !['DRAFT', 'RETURNED'].includes(String(record.Status))) {
      return warehouseVoucherFinishOperation_(sheets, operation.record, purchaseResult_(false, 'INVALID_STATE', 'Phiếu kiểm kê không ở trạng thái có thể gửi duyệt.'));
    }
    if (String(record.CreatedBy) !== actor.username) {
      return warehouseVoucherFinishOperation_(sheets, operation.record, purchaseResult_(false, 'FORBIDDEN', 'Chỉ người lập mới được gửi phiếu kiểm kê.'));
    }
    if (Number(request.expectedVersion) !== Number(record.Version)) {
      return warehouseVoucherFinishOperation_(sheets, operation.record, purchaseResult_(false, 'VERSION_CONFLICT', 'Phiếu kiểm kê đã được cập nhật. Hãy tải lại dữ liệu.'));
    }
    var lines = warehouseVoucherLineRecords_(sheets, record.Id, record.Version);
    var seen = warehouseVoucherApplyStockTakeCounts_(lines, items);
    var oldStatus = String(record.Status);
    mutationStarted = true;
    record.Version = Math.max(
      Number(record.Version) || 0,
      warehouseVoucherMaxLineVersion_(sheets, record.Id)
    ) + 1;
    record.Status = 'PENDING_APPROVAL';
    record.SubmittedBy = actor.username;
    record.SubmittedAt = new Date();
    record.UpdatedBy = actor.username;
    record.UpdatedAt = new Date();
    warehouseVoucherWriteLines_(sheets, record.Id, record.Version, lines);
    warehouseVoucherWriteRecord_(sheets.vouchers, 'vouchers', record);
    warehouseVoucherAudit_(sheets, actor, record, 'SUBMIT_STOCKTAKE', oldStatus, record.Status, '', {
      countedLines: Object.keys(seen).length
    });
    var result = purchaseResult_(true, 'OK', 'Phiếu kiểm kê đã được gửi chờ duyệt.', warehouseVoucherRecordToObject_(record, sheets));
    return warehouseVoucherFinishOperation_(sheets, operation.record, result);
  } catch (error) {
    if (operation && !operation.duplicate && sheets) {
      try {
        if (mutationStarted) warehouseVoucherSetOperationState_(sheets, operation.record, 'RECOVERY_REQUIRED', error.message || error);
        else warehouseVoucherCompleteOperation_(sheets, operation.record, warehouseVoucherErrorResult_(error, 'STOCKTAKE_FAILED'));
      } catch (stateError) {
        Logger.log('warehouseVoucherSubmitStockTake recovery marker failed: ' + String(stateError && stateError.message || stateError));
      }
    }
    if (mutationStarted) return purchaseResult_(false, 'RECOVERY_REQUIRED', 'Gửi kiểm kê bị gián đoạn; hãy thử lại cùng yêu cầu để đối soát.');
    return warehouseVoucherErrorResult_(error, 'STOCKTAKE_FAILED');
  } finally {
    if (acquired) lock.releaseLock();
  }
}

function warehouseVoucherTransition(token, request) {
  var lock = LockService.getScriptLock();
  var acquired = false;
  var sheets = null;
  var operation = null;
  var mutationStarted = false;
  try {
    var actor = purchaseRequireActor_(token);
    var key = warehouseVoucherOperationKey_(request && request.idempotencyKey);
    var voucherId = String(request && request.voucherId || '');
    var action = String(request && request.action || '').trim().toUpperCase();
    var reason = String(request && request.reason || '').trim();
    var allowReservedOverride = !!(request && request.allowReservedOverride);
    if (!voucherId || !['POST', 'SUBMIT', 'APPROVE', 'RETURN', 'CANCEL', 'CONFIRM', 'SHIP', 'RECEIVE'].includes(action)) {
      throw new Error('VALIDATION: Thao tác hoặc mã chứng từ không hợp lệ.');
    }
    if (action === 'RETURN' && !reason) throw new Error('VALIDATION: Cần nhập lý do trả lại phiếu.');
    var hashPayload = {
      voucherId: voucherId, action: action, expectedVersion: request.expectedVersion, reason: reason
    };
    if (allowReservedOverride) hashPayload.allowReservedOverride = true;
    var requestHash = purchaseHash_(JSON.stringify(hashPayload));
    sheets = warehouseVoucherRequiredSheets_();
    lock.waitLock(10000);
    acquired = true;
    operation = warehouseVoucherBeginOperation_(sheets, actor, key, action, requestHash, voucherId);
    if (operation.duplicate) {
      warehouseVoucherRequireOperationAccess_(actor, sheets, operation, voucherId);
      var replay = warehouseVoucherReplayResult_(operation.record, sheets);
      if (replay) return replay;
      if (['PROCESSING', 'RECOVERY_REQUIRED'].includes(String(operation.record.State)) &&
          ['POST', 'APPROVE'].includes(String(operation.record.OperationType))) {
        return warehouseVoucherResumePosting_(sheets, actor, operation.record);
      }
      if (['PROCESSING', 'RECOVERY_REQUIRED'].includes(String(operation.record.State)) &&
          ['SUBMIT', 'RETURN', 'CANCEL', 'CONFIRM', 'SHIP', 'RECEIVE'].includes(String(operation.record.OperationType))) {
        var current = warehouseVoucherFind_(sheets, voucherId);
        var expectedStatus = action === 'SUBMIT' ? 'PENDING_APPROVAL' :
          (action === 'RETURN' ? 'RETURNED' :
          (action === 'CANCEL' ? 'CANCELLED' :
          (action === 'CONFIRM' ? 'CONFIRMED' :
          (action === 'SHIP' ? 'SHIPPED' : 'RECEIVED'))));
        if (current && String(current.Status) === expectedStatus) {
          var completedResult = purchaseResult_(true, 'OK', 'Đã cập nhật trạng thái chứng từ kho.', warehouseVoucherRecordToObject_(current, sheets));
          warehouseVoucherCompleteOperation_(sheets, operation.record, completedResult);
          return completedResult;
        }
      }
      return purchaseResult_(false, 'RECOVERY_REQUIRED', 'Thao tác chứng từ đang dở dang; cần đối soát.');
    }
    var record = warehouseVoucherFind_(sheets, voucherId);
    if (!record) return warehouseVoucherFinishOperation_(sheets, operation.record, purchaseResult_(false, 'NOT_FOUND', 'Không tìm thấy chứng từ kho.'));
    warehouseVoucherRequireBranchAccess_(actor, record);
    if (Number(request.expectedVersion) !== Number(record.Version)) {
      return warehouseVoucherFinishOperation_(sheets, operation.record, purchaseResult_(false, 'VERSION_CONFLICT', 'Chứng từ đã được cập nhật. Hãy tải lại trước khi tiếp tục.'));
    }
    if (action === 'SUBMIT') {
      if (!warehouseVoucherIsSensitive_(record) || !['DRAFT', 'RETURNED'].includes(String(record.Status))) {
        return warehouseVoucherFinishOperation_(sheets, operation.record, purchaseResult_(false, 'INVALID_STATE', 'Chỉ phiếu nhạy cảm ở trạng thái nháp/trả lại mới gửi duyệt được.'));
      }
      if (String(record.CreatedBy) !== actor.username && !warehouseVoucherIsManager_(actor)) {
        return warehouseVoucherFinishOperation_(sheets, operation.record, purchaseResult_(false, 'FORBIDDEN', 'Chỉ người lập hoặc quản lý có quyền mới được gửi duyệt.'));
      }
      var priorStatus = String(record.Status);
      mutationStarted = true;
      record.Status = 'PENDING_APPROVAL';
      record.Version = Number(record.Version) + 1;
      record.SubmittedBy = actor.username;
      record.SubmittedAt = new Date();
      record.UpdatedBy = actor.username;
      record.UpdatedAt = new Date();
      warehouseVoucherWriteRecord_(sheets.vouchers, 'vouchers', record);
      warehouseVoucherAudit_(sheets, actor, record, 'SUBMIT', priorStatus, record.Status, '', {});
      return warehouseVoucherFinishTransition_(sheets, operation.record, record);
    }
    if (action === 'CONFIRM') {
      var confirmFrom = String(record.Status);
      mutationStarted = true;
      record.Status = 'CONFIRMED';
      record.Version = Number(record.Version) + 1;
      record.UpdatedBy = actor.username;
      record.UpdatedAt = new Date();
      warehouseVoucherWriteRecord_(sheets.vouchers, 'vouchers', record);
      warehouseVoucherAudit_(sheets, actor, record, 'CONFIRM', confirmFrom, record.Status, '', {});
      return warehouseVoucherFinishTransition_(sheets, operation.record, record);
    }
    if (action === 'SHIP') {
      var shipFrom = String(record.Status);
      mutationStarted = true;
      record.Status = 'SHIPPED';
      record.Version = Number(record.Version) + 1;
      record.UpdatedBy = actor.username;
      record.UpdatedAt = new Date();
      warehouseVoucherWriteRecord_(sheets.vouchers, 'vouchers', record);
      warehouseVoucherAudit_(sheets, actor, record, 'SHIP', shipFrom, record.Status, '', {});
      return warehouseVoucherFinishTransition_(sheets, operation.record, record);
    }
    if (action === 'RECEIVE') {
      var receiveFrom = String(record.Status);
      mutationStarted = true;
      record.Status = 'RECEIVED';
      record.Version = Number(record.Version) + 1;
      record.UpdatedBy = actor.username;
      record.UpdatedAt = new Date();
      warehouseVoucherWriteRecord_(sheets.vouchers, 'vouchers', record);
      warehouseVoucherAudit_(sheets, actor, record, 'RECEIVE', receiveFrom, record.Status, '', {});
      return warehouseVoucherFinishTransition_(sheets, operation.record, record);
    }
    if (action === 'CANCEL') {
      if (!['DRAFT', 'PENDING_APPROVAL', 'RETURNED', 'CONFIRMED', 'SHIPPED', 'RECEIVED'].includes(String(record.Status))) {
        return warehouseVoucherFinishOperation_(sheets, operation.record, purchaseResult_(false, 'INVALID_STATE', 'Chứng từ đã ghi tồn không thể hủy.'));
      }
      if (String(record.CreatedBy) !== actor.username && !warehouseVoucherIsManager_(actor)) {
        return warehouseVoucherFinishOperation_(sheets, operation.record, purchaseResult_(false, 'FORBIDDEN', 'Chỉ người lập hoặc quản lý có quyền mới được hủy.'));
      }
      var cancelledFrom = String(record.Status);
      mutationStarted = true;
      record.Status = 'CANCELLED';
      record.Version = Number(record.Version) + 1;
      record.CancelledBy = actor.username;
      record.CancelledAt = new Date();
      record.UpdatedBy = actor.username;
      record.UpdatedAt = new Date();
      warehouseVoucherWriteRecord_(sheets.vouchers, 'vouchers', record);
      warehouseVoucherAudit_(sheets, actor, record, 'CANCEL', cancelledFrom, record.Status, reason, {});
      return warehouseVoucherFinishTransition_(sheets, operation.record, record);
    }
    if (action === 'RETURN') {
      purchaseRequireActor_(token, ['admin', 'superadmin', 'manager']);
      if (String(record.Status) !== 'PENDING_APPROVAL' || !warehouseVoucherIsSensitive_(record)) {
        return warehouseVoucherFinishOperation_(sheets, operation.record, purchaseResult_(false, 'INVALID_STATE', 'Chứng từ không chờ duyệt.'));
      }
      if (String(record.CreatedBy) === actor.username) {
        return warehouseVoucherFinishOperation_(sheets, operation.record, purchaseResult_(false, 'SEGREGATION_OF_DUTIES', 'Người lập không được trả lại hoặc duyệt phiếu của mình.'));
      }
      var returnFrom = String(record.Status);
      mutationStarted = true;
      record.Status = 'RETURNED';
      record.Version = Number(record.Version) + 1;
      record.ReturnedBy = actor.username;
      record.ReturnedAt = new Date();
      record.ReturnReason = reason;
      record.UpdatedBy = actor.username;
      record.UpdatedAt = new Date();
      warehouseVoucherWriteRecord_(sheets.vouchers, 'vouchers', record);
      warehouseVoucherAudit_(sheets, actor, record, 'RETURN', returnFrom, record.Status, reason, {});
      return warehouseVoucherFinishTransition_(sheets, operation.record, record);
    }
    if (action === 'APPROVE') {
      purchaseRequireActor_(token, ['admin', 'superadmin', 'manager']);
      if (String(record.Status) !== 'PENDING_APPROVAL' || !warehouseVoucherIsSensitive_(record)) {
        return warehouseVoucherFinishOperation_(sheets, operation.record, purchaseResult_(false, 'INVALID_STATE', 'Chứng từ không ở trạng thái chờ duyệt.'));
      }
      if (String(record.CreatedBy) === actor.username) {
        return warehouseVoucherFinishOperation_(sheets, operation.record, purchaseResult_(false, 'SEGREGATION_OF_DUTIES', 'Người lập không được tự duyệt phiếu của mình.'));
      }
    } else if (action === 'POST') {
      if ((warehouseVoucherIsSensitive_(record) && String(record.Type) !== 'TRANSFER') || !['DRAFT', 'RETURNED', 'PENDING_APPROVAL', 'CONFIRMED', 'SHIPPED', 'RECEIVED'].includes(String(record.Status))) {
        return warehouseVoucherFinishOperation_(sheets, operation.record, purchaseResult_(false, 'INVALID_STATE', 'Chứng từ này không được ghi trực tiếp hoặc không ở trạng thái hợp lệ để ghi sổ.'));
      }
      if (String(record.CreatedBy) !== actor.username && !warehouseVoucherIsManager_(actor)) {
        return warehouseVoucherFinishOperation_(sheets, operation.record, purchaseResult_(false, 'FORBIDDEN', 'Chỉ người lập hoặc quản lý có quyền mới được ghi chứng từ.'));
      }
    }
    if (action === 'POST' || action === 'APPROVE') {
      var postingLines = warehouseVoucherLineRecords_(sheets, record.Id);
      warehouseVoucherFefoAllocations_(record, postingLines);
      var orderMarker = String(record.Reason || '').match(/\[\[SO:([^\]]+)\]\]/i);
      if (record.Type === 'EXPORT' && !record.ReversedFromVoucherId && orderMarker) {
        // The transition lock also serializes other vouchers posting against this order.
        var orderNumber = decodeURIComponent(orderMarker[1]);
        var order = festiveReadReconciledOrders_(actor, record.SourceBranch).find(function(o) {
          return o.festiveWarehouse === record.SourceBranch && o.orderNumber === orderNumber;
        });
        if (!order || ['CANCELLED','CANCELED','VOID','DEDUCTED'].includes(order.status)) {
          throw new Error('VALIDATION: Đơn đã xuất đủ, đã hủy hoặc không thuộc kho xuất.');
        }
        postingLines.forEach(function(line) {
          var balance = order.fulfillment[String(line.code).trim().toUpperCase()];
          if (!balance || line.quantity > Math.max(0, balance.remaining - balance.pending)) {
            throw new Error('VALIDATION: Số xuất vượt số còn phải lập phiếu cho mã ' + line.code);
          }
        });
      }
    }
    operation.record.VoucherId = record.Id;
    mutationStarted = true;
    return warehouseVoucherPost_(sheets, actor, record, operation.record, action, allowReservedOverride);
  } catch (error) {
    if (operation && !operation.duplicate && sheets) {
      try {
        if (mutationStarted) warehouseVoucherSetOperationState_(sheets, operation.record, 'RECOVERY_REQUIRED', error.message || error);
        else warehouseVoucherCompleteOperation_(sheets, operation.record, warehouseVoucherErrorResult_(error, 'TRANSITION_FAILED'));
      } catch (stateError) {
        Logger.log('warehouseVoucherTransition recovery marker failed: ' + String(stateError && stateError.message || stateError));
      }
    }
    if (mutationStarted) return purchaseResult_(false, 'RECOVERY_REQUIRED', 'Cập nhật chứng từ bị gián đoạn; hãy thử lại cùng yêu cầu để đối soát.');
    return warehouseVoucherErrorResult_(error, 'TRANSITION_FAILED');
  } finally {
    if (acquired) lock.releaseLock();
  }
}

function warehouseVoucherFinishTransition_(sheets, operation, record) {
  var result = purchaseResult_(true, 'OK', 'Đã cập nhật trạng thái chứng từ kho.', warehouseVoucherRecordToObject_(record, sheets));
  warehouseVoucherCompleteOperation_(sheets, operation, result);
  return result;
}

function warehouseVoucherBuildLedgerRows_(actor, record, operation, lines) {
  var timestamp = new Date();
  var rows = [];
  var expected = [];
  var date = warehouseNormalizeDateString_(record.VoucherDate);
  var postingActor = String(operation.Actor || actor.username);
  var transfer = String(record.Type) === 'TRANSFER';
  lines.forEach(function(line) {
    var qty = String(record.Type) === 'STOCKTAKE'
      ? Number(line.variance)
      : Number(line.quantity);
    if (String(record.Type) === 'STOCKTAKE') {
      if (line.actualQty === null || line.actualQty === undefined || !isFinite(qty) || qty === 0) return;
    }
    var note = '[' + record.VoucherNumber + '] ' + String(record.Reason || '');
    if (record.ReversedFromVoucherId) note += ' | Đảo chứng từ: ' + String(record.ReversedFromVoucherId);
    if (line.note) note += ' | ' + String(line.note);
    var vendor = String(record.Partner || '');
    if (transfer) {
      var source = record.SourceBranch;
      var destination = record.DestinationBranch;
      var outId = String(line.lineId) + ':OUT';
      var inId = String(line.lineId) + ':IN';
      expected.push(outId, inId);
      rows.push([
        timestamp, 'TRANSFER_OUT', line.code, line.name, line.unit, Math.abs(qty),
        postingActor, source, record.Partner, note + ' | Đến kho: ' + destination,
        date, 'DONE', vendor, record.Id, operation.OperationId, outId
      ]);
      rows.push([
        timestamp, 'TRANSFER_IN', line.code, line.name, line.unit, Math.abs(qty),
        postingActor, destination, record.Partner, note + ' | Từ kho: ' + source,
        date, 'DONE', vendor, record.Id, operation.OperationId, inId
      ]);
    } else {
      var action = String(line.ledgerAction || record.Type).toUpperCase();
      if (record.ReversedFromVoucherId) {
        if (action === 'IMPORT' || action === 'RETURN') action = 'EXPORT';
        else if (action === 'EXPORT') action = 'IMPORT';
      }
      if (String(record.Type) === 'STOCKTAKE') action = qty > 0 ? 'IMPORT' : 'EXPORT';
      var lineId = String(line.lineId);
      expected.push(lineId);
      rows.push([
        timestamp, action, line.code, line.name, line.unit, Math.abs(qty),
        postingActor, record.SourceBranch, record.Partner || '', note, date, 'DONE',
        vendor, record.Id, operation.OperationId, lineId
      ]);
    }
  });
  return { rows: rows, expected: expected };
}

function warehouseVoucherValidateTransferStock_(record, lines) {
  if (String(record.Type) !== 'TRANSFER') return;
  var sourceBranch = String(record.SourceBranch || '').trim().toUpperCase();
  if (!sourceBranch) return;
  var ss = getPurchaseSpreadsheet_();
  var logData = warehouseLedgerDataForScope_(ss, sourceBranch);
  if (!Array.isArray(logData) || logData.length <= 1) return;
  var stockMap = {};
  for (var i = 1; i < logData.length; i++) {
    var row = logData[i];
    var rowBranch = String(row[7] || '').trim().toUpperCase();
    if (rowBranch !== sourceBranch) continue;
    var code = String(row[2] || '').trim().toUpperCase();
    if (!code) continue;
    var action = String(row[1] || '').trim().toUpperCase();
    var qty = Number(row[5]) || 0;
    var status = String(row[11] || '').trim().toUpperCase();
    if (!stockMap[code]) stockMap[code] = 0;
    if (action === 'IMPORT' || action === 'RETURN' || action === 'TRANSFER_IN') {
      stockMap[code] += qty;
    } else if (action === 'EXPORT') {
      stockMap[code] -= qty;
    } else if (action === 'TRANSFER_OUT' &&
               (status === 'DONE' || status === 'COMPLETED' || status === 'HOÀN THÀNH' || status === 'POSTED')) {
      stockMap[code] -= qty;
    }
  }
  lines.forEach(function(line) {
    var codeKey = String(line.code || '').trim().toUpperCase();
    var reqQty = Math.abs(Number(line.quantity) || 0);
    var availQty = Number(stockMap[codeKey] || 0);
    if (reqQty > availQty) {
      throw new Error('VALIDATION: Kho nguồn [' + sourceBranch + '] không đủ tồn kho cho mã [' + line.code + '] (Tồn hiện tại: ' + availQty + ', Yêu cầu chuyển: ' + reqQty + ').');
    }
  });
}

function warehouseVoucherValidateFestiveReservation_(actor, record, lines, allowReservedOverride) {
  if (allowReservedOverride) return;
  var type = String(record && record.Type || '').trim().toUpperCase();
  if (!['MOVEMENT_JOURNAL', 'ADJUSTMENT', 'STOCKTAKE'].includes(type)) return;
  var sourceBranch = String(record && record.SourceBranch || '').trim().toUpperCase();
  if (!sourceBranch) return;
  var mappings = typeof warehouseFestiveMappingsOrEmpty_ === 'function' ? warehouseFestiveMappingsOrEmpty_() : [];
  var isFestive = mappings.some(function(m) { return String(m && m.code || '').trim().toUpperCase() === sourceBranch; });
  if (!isFestive) return;

  var netDeltaBySku = {};
  var hasReduction = false;
  (lines || []).forEach(function(line) {
    var sku = String(line && line.code || '').trim().toUpperCase();
    if (!sku) return;
    var qty = Math.abs(Number(line.quantity) || 0);
    if (!qty) return;
    var action = String(line.ledgerAction || '').trim().toUpperCase();
    var signed = action === 'EXPORT' ? -qty : qty;
    netDeltaBySku[sku] = (netDeltaBySku[sku] || 0) + signed;
  });
  Object.keys(netDeltaBySku).forEach(function(sku) {
    if (netDeltaBySku[sku] < 0) hasReduction = true;
  });
  if (!hasReduction) return;
  if (typeof festiveReadReconciledOrders_ !== 'function') return;

  var ss = getPurchaseSpreadsheet_();
  var ordersSheet = ss && typeof ss.getSheetByName === 'function' ? ss.getSheetByName('FESTIVE_ORDERS') : null;
  if (!ordersSheet || (typeof ordersSheet.getLastRow === 'function' && ordersSheet.getLastRow() <= 1)) return;
  var logData = warehouseLedgerDataForScope_(ss, sourceBranch);
  var physicalBySku = {};
  if (Array.isArray(logData) && logData.length > 1) {
    for (var i = 1; i < logData.length; i++) {
      var row = logData[i];
      if (String(row[7] || '').trim().toUpperCase() !== sourceBranch) continue;
      var code = String(row[2] || '').trim().toUpperCase();
      if (!code) continue;
      var rowAction = String(row[1] || '').trim().toUpperCase();
      var rowQty = Number(row[5]) || 0;
      var rowStatus = String(row[11] || '').trim().toUpperCase();
      if (!physicalBySku[code]) physicalBySku[code] = 0;
      if (rowAction === 'IMPORT' || rowAction === 'RETURN' || rowAction === 'TRANSFER_IN') {
        physicalBySku[code] += rowQty;
      } else if (['EXPORT', 'XUẤT', 'PXK', 'TRANSFER_OUT'].includes(rowAction) &&
                 ['DONE', 'COMPLETED', 'HOÀN THÀNH', 'POSTED'].includes(rowStatus)) {
        physicalBySku[code] -= rowQty;
      }
    }
  }

  var orders = festiveReadReconciledOrders_(actor, sourceBranch, Array.isArray(logData) && logData.length > 1 ? logData.slice(1) : []);
  var reservedBySku = {};
  var orderRefsBySku = {};
  (orders || []).forEach(function(order) {
    // Commercial ERP rule: ONLY RESERVED orders hold physical stock; UNALLOCATED orders are ignored
    if (String(order && order.status || '').trim().toUpperCase() !== 'RESERVED') return;
    var fulfillment = order.fulfillment || {};
    Object.keys(fulfillment).forEach(function(rawSku) {
      var sku = String(rawSku || '').trim().toUpperCase();
      var fLine = fulfillment[rawSku];
      var remaining = Math.max(0, (Number(fLine && fLine.ordered) || 0) - (Number(fLine && fLine.posted) || 0));
      if (!sku || remaining <= 0) return;
      reservedBySku[sku] = (reservedBySku[sku] || 0) + remaining;
      if (!orderRefsBySku[sku]) orderRefsBySku[sku] = [];
      if (order.orderNumber && orderRefsBySku[sku].indexOf(order.orderNumber) === -1) {
        orderRefsBySku[sku].push(order.orderNumber);
      }
    });
  });

  Object.keys(netDeltaBySku).forEach(function(sku) {
    var delta = netDeltaBySku[sku];
    if (delta >= 0) return;
    var reserved = Number(reservedBySku[sku] || 0);
    if (reserved <= 0) return;
    var projected = Number(((physicalBySku[sku] || 0) + delta).toFixed(6));
    if (projected < reserved) {
      var refs = (orderRefsBySku[sku] || []).join(', ');
      throw new Error('RESERVATION_CONFLICT: Không thể ghi sổ điều chỉnh giảm mã [' + sku + '] xuống ' + projected +
        ' vì đang có ' + reserved + ' sản phẩm đã giữ chỗ (RESERVED)' + (refs ? ' cho đơn [' + refs + ']' : '') +
        '. Vui lòng giải phóng giữ chỗ trước khi giảm kho.');
    }
  });
}

function warehouseVoucherPost_(sheets, actor, record, operation, action, allowReservedOverride) {
  var fromStatus = String(record.Status);
  var now = new Date();
  var lines = warehouseVoucherLineRecords_(sheets, record.Id);
  warehouseVoucherValidateTransferStock_(record, lines);
  warehouseVoucherValidateFestiveReservation_(actor, record, lines, allowReservedOverride);
  var fefoAllocations = warehouseVoucherFefoAllocations_(record, lines);
  var posting = warehouseVoucherBuildLedgerRows_(actor, record, operation, lines);
  operation.ExpectedLedgerLineIds = warehouseVoucherLineIntent_(posting.expected);
  operation.VoucherId = record.Id;
  warehouseVoucherWriteRecord_(sheets.operations, 'operations', operation);
  if (action === 'APPROVE') {
    record.ApprovedBy = actor.username;
    record.ApprovedAt = now;
  }
  record.Status = 'POSTING';
  record.Version = Number(record.Version) + 1;
  record.CurrentPostingOperationId = operation.OperationId;
  record.UpdatedBy = actor.username;
  record.UpdatedAt = now;
  record.RecoveryError = '';
  warehouseVoucherWriteRecord_(sheets.vouchers, 'vouchers', record);
  warehouseVoucherAudit_(sheets, actor, record, action, fromStatus, 'POSTING', '', {
    expectedLedgerLineIds: operation.ExpectedLedgerLineIds.startsWith('sha256:') ? operation.ExpectedLedgerLineIds : posting.expected
  });
  try {
    warehouseVoucherRecordFefoAllocations_(record, fefoAllocations, actor);
    warehouseVoucherAppendMissingLedgerRows_(sheets, operation, posting);
    record.Status = 'POSTED';
    record.Version = Number(record.Version) + 1;
    record.UpdatedBy = actor.username;
    record.UpdatedAt = new Date();
    record.RecoveryError = '';
    warehouseVoucherWriteRecord_(sheets.vouchers, 'vouchers', record);
    warehouseVoucherAudit_(sheets, actor, record, action === 'APPROVE' ? 'APPROVE_AND_POST' : 'POST',
      'POSTING', 'POSTED', '', { rowCount: posting.rows.length });
    var result = purchaseResult_(true, 'OK', 'Đã ghi sổ chứng từ kho ' + record.VoucherNumber + '.', warehouseVoucherRecordToObject_(record, sheets));
    warehouseVoucherCompleteOperation_(sheets, operation, result);
    return result;
  } catch (error) {
    record.Status = 'RECOVERY_REQUIRED';
    record.Version = Number(record.Version) + 1;
    record.UpdatedBy = actor.username;
    record.UpdatedAt = new Date();
    record.RecoveryError = String(error && error.message || error).slice(0, 500);
    warehouseVoucherWriteRecord_(sheets.vouchers, 'vouchers', record);
    warehouseVoucherAudit_(sheets, actor, record, 'POST_RECOVERY_REQUIRED', 'POSTING', record.Status, record.RecoveryError, {});
    warehouseVoucherSetOperationState_(sheets, operation, 'RECOVERY_REQUIRED', record.RecoveryError);
    return purchaseResult_(false, 'RECOVERY_REQUIRED', 'Chưa thể xác nhận ghi sổ. Không gửi lại bằng mã khác; hãy dùng thao tác phục hồi.', {
      voucherId: record.Id, voucherNumber: record.VoucherNumber, status: record.Status
    });
  }
}

function warehouseVoucherLineIntent_(ids) {
  var json = JSON.stringify(ids);
  return json.length > 48000 ? 'sha256:' + purchaseHash_(json) : json;
}

function warehouseVoucherAppendMissingLedgerRows_(sheets, operation, posting) {
  var expected = posting.expected;
  if (operation.ExpectedLedgerLineIds !== warehouseVoucherLineIntent_(expected) &&
      operation.ExpectedLedgerLineIds !== JSON.stringify(expected)) {
    throw new Error('LEDGER_CONFLICT: Danh sách dòng cần ghi không khớp với ý định đã lưu.');
  }
  var spreadsheet = getPurchaseSpreadsheet_();
  var mappings = warehouseFestiveMappingsOrEmpty_();
  var sheetsByName = {};
  var rowsByLineId = {};
  warehouseLedgerSheetsForScope_(spreadsheet, 'ALL').forEach(function(sheet) {
    var sheetName = sheet.getName();
    sheetsByName[sheetName] = sheet;
    var values = sheet.getLastRow() > 1
      ? sheet.getRange(2, 1, sheet.getLastRow() - 1, 16).getValues()
      : [];
    values.forEach(function(row) {
      var lineId = String(row[15] || '').trim();
      if (!lineId) return;
      if (rowsByLineId[lineId]) {
        throw new Error('LEDGER_CONFLICT: ID dòng ledger bị trùng giữa các sổ kho.');
      }
      rowsByLineId[lineId] = { sheetName: sheetName, values: row };
    });
  });

  var normalizedDates = Object.create(null);
  function ledgerCellMatches(actual, intended, column) {
    if (column === 10 && actual instanceof Date) {
      var ms = actual.getTime();
      if (!(ms in normalizedDates)) normalizedDates[ms] = warehouseNormalizeDateString_(actual);
      actual = normalizedDates[ms];
    }
    return String(actual || '') === String(intended || '');
  }
  var targetsByCode = Object.create(null);
  function targetFor(code) {
    if (!targetsByCode[code]) targetsByCode[code] = warehouseLedgerSheetForCode_(spreadsheet, code, mappings).getName();
    return targetsByCode[code];
  }
  var missingBySheet = {};
  var expectedByLineId = {};
  posting.rows.forEach(function(row) { expectedByLineId[String(row[15])] = row; });
  posting.rows.forEach(function(row) {
    var lineId = String(row[15] || '').trim();
    var targetName = targetFor(row[7]);
    var existing = rowsByLineId[lineId];
    if (existing) {
      if (existing.sheetName !== targetName ||
          String(existing.values[13]) !== String(operation.VoucherId) ||
          String(existing.values[14]) !== String(operation.OperationId)) {
        throw new Error('LEDGER_CONFLICT: Dòng ledger đã tồn tại nhưng không thuộc thao tác này.');
      }
      var expectedRow = expectedByLineId[lineId];
      for (var column = 1; column < 16; column++) {
        if (!ledgerCellMatches(existing.values[column], expectedRow[column], column)) {
          throw new Error('LEDGER_CONFLICT: Dòng ledger hiện có khác với nội dung đã định ghi.');
        }
      }
      return;
    }
    if (!missingBySheet[targetName]) missingBySheet[targetName] = [];
    missingBySheet[targetName].push(row);
  });

  Object.keys(missingBySheet).forEach(function(sheetName) {
    var sheet = sheetsByName[sheetName];
    var missingRows = missingBySheet[sheetName];
    warehouseVoucherAppendRows_(sheet, missingRows);
  });

  var verified = {};
  warehouseLedgerSheetsForScope_(spreadsheet, 'ALL').forEach(function(sheet) {
    var sheetName = sheet.getName();
    var verifiedRows = sheet.getLastRow() > 1
      ? sheet.getRange(2, 1, sheet.getLastRow() - 1, 16).getValues()
      : [];
    verifiedRows.forEach(function(row) {
      if (String(row[14] || '') === String(operation.OperationId)) {
        verified[String(row[15] || '')] = { sheetName: sheetName, values: row };
      }
    });
  });
  if (Object.keys(verified).length !== expected.length ||
      expected.some(function(id) {
        var entry = verified[id];
        if (!entry) return true;
        var expectedRow = expectedByLineId[id];
        var target = targetFor(expectedRow[7]);
        if (entry.sheetName !== target) return true;
        for (var column = 1; column < 16; column++) {
          if (!ledgerCellMatches(entry.values[column], expectedRow[column], column)) return true;
        }
        return false;
      })) {
    throw new Error('LEDGER_INCOMPLETE: Chưa ghi đủ các dòng ledger kỳ vọng.');
  }
}

function warehouseVoucherResumePosting_(sheets, actor, operation) {
  var record = warehouseVoucherFind_(sheets, operation.VoucherId);
  if (!record) return purchaseResult_(false, 'NOT_FOUND', 'Không tìm thấy chứng từ cần phục hồi.');
  warehouseVoucherRequireBranchAccess_(actor, record);
  if (!warehouseVoucherIsManager_(actor)) {
    return purchaseResult_(false, 'FORBIDDEN', 'Chỉ quản lý có quyền tại kho mới được phục hồi ghi sổ.');
  }
  if (!['DRAFT', 'PENDING_APPROVAL', 'RECOVERY_REQUIRED', 'POSTING'].includes(String(record.Status))) {
    return purchaseResult_(false, 'INVALID_STATE', 'Chứng từ không cần phục hồi.');
  }
  if (!operation.ExpectedLedgerLineIds) {
    return purchaseResult_(false, 'RECOVERY_REQUIRED', 'Thiếu ý định dòng ledger; cần kiểm tra thủ công.');
  }
  var sourceOperation = String(operation.OperationType);
  var action = sourceOperation === 'APPROVE' ? 'APPROVE' : 'POST';
  if (String(record.Status) !== 'POSTING') {
    if (action === 'APPROVE') {
      record.ApprovedBy = String(operation.Actor);
      if (!record.ApprovedAt) record.ApprovedAt = new Date();
    }
    record.Status = 'POSTING';
    record.Version = Number(record.Version) + 1;
    record.RecoveryError = '';
    record.UpdatedBy = actor.username;
    record.UpdatedAt = new Date();
    warehouseVoucherWriteRecord_(sheets.vouchers, 'vouchers', record);
  }
  var lines = warehouseVoucherLineRecords_(sheets, record.Id);
  var posting = warehouseVoucherBuildLedgerRows_(actor, record, operation, lines);
  try {
    var fefoAllocations = warehouseVoucherFefoAllocations_(record, lines);
    warehouseVoucherRecordFefoAllocations_(record, fefoAllocations, actor);
    warehouseVoucherAppendMissingLedgerRows_(sheets, operation, posting);
    record.Status = 'POSTED';
    record.Version = Number(record.Version) + 1;
    record.UpdatedBy = actor.username;
    record.UpdatedAt = new Date();
    record.RecoveryError = '';
    warehouseVoucherWriteRecord_(sheets.vouchers, 'vouchers', record);
    warehouseVoucherAudit_(sheets, actor, record, 'RECOVER_POST', 'POSTING', 'POSTED', '', {
      operationId: operation.OperationId
    });
    var result = purchaseResult_(true, 'OK', 'Đã phục hồi và đối soát chứng từ kho.', warehouseVoucherRecordToObject_(record, sheets));
    warehouseVoucherCompleteOperation_(sheets, operation, result);
    return result;
  } catch (error) {
    record.Status = 'RECOVERY_REQUIRED';
    record.Version = Number(record.Version) + 1;
    record.RecoveryError = String(error && error.message || error).slice(0, 500);
    record.UpdatedBy = actor.username;
    record.UpdatedAt = new Date();
    warehouseVoucherWriteRecord_(sheets.vouchers, 'vouchers', record);
    warehouseVoucherSetOperationState_(sheets, operation, 'RECOVERY_REQUIRED', record.RecoveryError);
    return purchaseResult_(false, 'RECOVERY_REQUIRED', 'Phục hồi chưa hoàn tất; cần kiểm tra sổ ledger.', {
      voucherId: record.Id, voucherNumber: record.VoucherNumber, status: record.Status
    });
  }
}

function warehouseVoucherRecover(token, voucherId) {
  var lock = LockService.getScriptLock();
  var acquired = false;
  try {
    var actor = purchaseRequireActor_(token, ['admin', 'superadmin', 'manager']);
    var sheets = warehouseVoucherRequiredSheets_();
    lock.waitLock(10000);
    acquired = true;
    var record = warehouseVoucherFind_(sheets, voucherId);
    if (!record) return purchaseResult_(false, 'NOT_FOUND', 'Không tìm thấy chứng từ cần phục hồi.');
    warehouseVoucherRequireBranchAccess_(actor, record);
    if (String(record.Status) !== 'RECOVERY_REQUIRED') {
      return purchaseResult_(false, 'INVALID_STATE', 'Chứng từ không ở trạng thái cần phục hồi.');
    }
    var operation = warehouseVoucherRows_(sheets.operations, 'operations').filter(function(row) {
      return String(row.VoucherId) === String(record.Id) &&
        ['POST', 'APPROVE'].includes(String(row.OperationType)) &&
        ['RECOVERY_REQUIRED', 'PROCESSING'].includes(String(row.State));
    }).pop();
    if (!operation) return purchaseResult_(false, 'RECOVERY_REQUIRED', 'Không tìm thấy ý định ghi cần đối soát.');
    return warehouseVoucherResumePosting_(sheets, actor, operation);
  } catch (error) {
    return warehouseVoucherErrorResult_(error, 'RECOVERY_FAILED');
  } finally {
    if (acquired) lock.releaseLock();
  }
}

function warehouseVoucherCreateReversal(token, request) {
  var lock = LockService.getScriptLock();
  var acquired = false;
  var sheets = null;
  var operation = null;
  var mutationStarted = false;
  try {
    var actor = purchaseRequireActor_(token);
    var key = warehouseVoucherOperationKey_(request && request.idempotencyKey);
    var originalId = String(request && request.voucherId || '');
    var requestHash = purchaseHash_(JSON.stringify({ originalId: originalId }));
    sheets = warehouseVoucherRequiredSheets_();
    lock.waitLock(10000);
    acquired = true;
    operation = warehouseVoucherBeginOperation_(sheets, actor, key, 'CREATE_REVERSAL', requestHash, '');
    if (operation.duplicate) {
      warehouseVoucherRequireOperationAccess_(actor, sheets, operation, '');
      var replay = warehouseVoucherReplayResult_(operation.record, sheets);
      if (replay) return replay;
      var interruptedId = String(operation.record.VoucherId || '');
      var interrupted = interruptedId ? warehouseVoucherFind_(sheets, interruptedId) : null;
      var actualLineIds = interrupted
        ? warehouseVoucherLineRecords_(sheets, interrupted.Id, interrupted.Version).map(function(line) { return line.lineId; })
        : [];
      if (interrupted && String(interrupted.ReversedFromVoucherId) === originalId &&
          String(interrupted.Status) === 'DRAFT' &&
          operation.record.ExpectedLedgerLineIds === warehouseVoucherLineIntent_(actualLineIds)) {
        warehouseVoucherRequireBranchAccess_(actor, interrupted);
        var recoveredReversal = purchaseResult_(true, 'OK', 'Đã phục hồi bản nháp chứng từ đảo.', warehouseVoucherRecordToObject_(interrupted, sheets));
        return warehouseVoucherFinishOperation_(sheets, operation.record, recoveredReversal);
      }
      return purchaseResult_(false, 'RECOVERY_REQUIRED', 'Tạo chứng từ đảo đang dở dang; cần đối soát.');
    }
    var original = warehouseVoucherFind_(sheets, originalId);
    if (!original || String(original.Status) !== 'POSTED') {
      return warehouseVoucherFinishOperation_(sheets, operation.record, purchaseResult_(false, 'INVALID_STATE', 'Chỉ chứng từ đã ghi sổ mới được đảo.'));
    }
    warehouseVoucherRequireBranchAccess_(actor, original);
    if (warehouseVoucherRows_(sheets.vouchers, 'vouchers').some(function(record) {
      return String(record.ReversedFromVoucherId) === String(original.Id) && String(record.Status) !== 'CANCELLED';
    })) {
      return warehouseVoucherFinishOperation_(sheets, operation.record, purchaseResult_(false, 'DUPLICATE_REVERSAL', 'Chứng từ gốc đã có phiếu đảo.'));
    }
    var originalLines = warehouseVoucherLineRecords_(sheets, original.Id);
    if (!originalLines.length) return warehouseVoucherFinishOperation_(sheets, operation.record, purchaseResult_(false, 'SCHEMA_MISMATCH', 'Không tìm thấy dòng chứng từ gốc.'));
    var reversalLines = originalLines.filter(function(line) {
      return String(original.Type) !== 'STOCKTAKE' || Number(line.variance || 0) !== 0;
    }).map(function(line) {
      return {
        lineId: Utilities.getUuid(),
        code: line.code,
        name: line.name,
        unit: line.unit,
        quantity: line.quantity,
        price: line.price,
        note: line.note,
        ledgerAction: String(line.ledgerAction || original.Type).toUpperCase(),
        snapshotQty: null,
        actualQty: null,
        variance: null
      };
    });
    if (!reversalLines.length) {
      return warehouseVoucherFinishOperation_(sheets, operation.record, purchaseResult_(false, 'INVALID_STATE', 'Chứng từ gốc không tạo phát sinh tồn để đảo.'));
    }
    var normalized = {
      voucherNumber: 'REV-' + Utilities.getUuid().replace(/-/g, '').substring(0, 20).toUpperCase(),
      type: String(original.Type) === 'STOCKTAKE' ? 'ADJUSTMENT' : String(original.Type),
      sourceBranch: String(original.Type) === 'TRANSFER' ? String(original.DestinationBranch) : String(original.SourceBranch),
      destinationBranch: String(original.Type) === 'TRANSFER' ? String(original.SourceBranch) : '',
      voucherDate: Utilities.formatDate(new Date(), (typeof getSystemTimeZone_ === 'function' ? getSystemTimeZone_() : ((typeof Session !== 'undefined' && Session && typeof Session.getScriptTimeZone === 'function' && Session.getScriptTimeZone()) || 'UTC')), 'yyyy-MM-dd'),
      partner: String(original.Partner || ''),
      reason: 'Đảo chứng từ ' + String(original.VoucherNumber),
      lines: reversalLines
    };
    mutationStarted = true;
    var recordId = Utilities.getUuid();
    operation.record.VoucherId = recordId;
    operation.record.ExpectedLedgerLineIds = warehouseVoucherLineIntent_(reversalLines.map(function(line) { return line.lineId; }));
    warehouseVoucherWriteRecord_(sheets.operations, 'operations', operation.record);
    var record = warehouseVoucherCreateRecord_(sheets, actor, normalized, recordId, 1, 'DRAFT');
    record.ReversedFromVoucherId = original.Id;
    warehouseVoucherWriteRecord_(sheets.vouchers, 'vouchers', record);
    warehouseVoucherAudit_(sheets, actor, record, 'CREATE_REVERSAL', '', 'DRAFT', '', {
      originalVoucherId: original.Id
    });
    operation.record.VoucherId = record.Id;
    var result = purchaseResult_(true, 'OK', 'Đã tạo bản nháp chứng từ đảo; cần gửi duyệt trước khi ghi tồn.', warehouseVoucherRecordToObject_(record, sheets));
    return warehouseVoucherFinishOperation_(sheets, operation.record, result);
  } catch (error) {
    if (operation && !operation.duplicate && sheets) {
      try {
        if (mutationStarted) warehouseVoucherSetOperationState_(sheets, operation.record, 'RECOVERY_REQUIRED', error.message || error);
        else warehouseVoucherCompleteOperation_(sheets, operation.record, warehouseVoucherErrorResult_(error, 'REVERSAL_FAILED'));
      } catch (stateError) {
        Logger.log('warehouseVoucherCreateReversal recovery marker failed: ' + String(stateError && stateError.message || stateError));
      }
    }
    if (mutationStarted) return purchaseResult_(false, 'RECOVERY_REQUIRED', 'Tạo phiếu đảo bị gián đoạn; hãy thử lại cùng yêu cầu để đối soát.');
    return warehouseVoucherErrorResult_(error, 'REVERSAL_FAILED');
  } finally {
    if (acquired) lock.releaseLock();
  }
}

function warehouseVoucherListForActor_(actor, mode, branchFilter) {
  var sheets = warehouseVoucherEnsureSheets_(false);
  if (!sheets) return [];
  warehouseVoucherValidateLedgerMetadata_();
  var modeValue = String(mode || 'ALL').trim().toUpperCase();
  if (modeValue === 'PNK') modeValue = 'IMPORT';
  if (modeValue === 'PXK') modeValue = 'EXPORT';
  if (modeValue === 'PCK' || modeValue === 'PDC') modeValue = 'TRANSFER';
  if (modeValue === 'PRT') modeValue = 'RETURN';
  var branch = String(branchFilter || 'ALL').trim().toUpperCase();
  var festiveMappings = warehouseFestiveMappingsOrEmpty_();
  if (branch !== 'ALL' && !(actor && actor.isGlobal)) {
    try {
      warehouseResolveAuthorizedWarehouse_(actor, branch, festiveMappings);
    } catch (e) {
      return [];
    }
  }

  var allVouchers = warehouseVoucherRows_(sheets.vouchers, 'vouchers');
  var matching = allVouchers.filter(function(record) {
    if (!(actor && actor.isGlobal)) {
      if (!warehouseActorCanAccessWarehouse_(actor, record.SourceBranch, festiveMappings)) return false;
      if (String(record.Type).toUpperCase() === 'TRANSFER' &&
          !warehouseActorCanAccessWarehouse_(actor, record.DestinationBranch, festiveMappings)) return false;
    }
    if (branch !== 'ALL' && String(record.SourceBranch).toUpperCase() !== branch &&
        String(record.DestinationBranch).toUpperCase() !== branch) return false;
    var type = String(record.Type || '').toUpperCase();
    if (modeValue === 'IMPORT' && type !== 'IMPORT' && type !== 'PNK') return false;
    if (modeValue === 'EXPORT' && type !== 'EXPORT' && type !== 'PXK') return false;
    if (modeValue === 'TRANSFER' && type !== 'TRANSFER' && type !== 'PCK') return false;
    if (modeValue === 'RETURN' && type !== 'RETURN' && type !== 'PRT') return false;
    if (modeValue === 'ADJUSTMENT' && type !== 'ADJUSTMENT' && type !== 'DC') return false;
    if (modeValue === 'STOCKTAKE' && type !== 'STOCKTAKE' && type !== 'STK') return false;
    if ((modeValue === 'MOVEMENT_JOURNAL' || modeValue === 'MJ') && type !== 'MOVEMENT_JOURNAL' && type !== 'MJ') return false;
    return true;
  });

  var allLines = warehouseVoucherRows_(sheets.lines, 'lines');
  var linesByVoucher = {};
  allLines.forEach(function(line) {
    var vId = String(line.VoucherId || '');
    if (!linesByVoucher[vId]) linesByVoucher[vId] = [];
    linesByVoucher[vId].push(line);
  });

  return matching.map(function(record) {
    return warehouseVoucherRecordToObject_(record, sheets, linesByVoucher[String(record.Id)]);
  });
}

function getFestiveWarehouseStores(token) {
  try {
    var actor = purchaseRequireActor_(token);
    var spreadsheet = getPurchaseSpreadsheet_();
    var configSheet = spreadsheet.getSheetByName('Config_Warehouse');
    if (!configSheet || configSheet.getLastRow() < 2) {
      throw new Error('FESTIVE_CONFIG_MISSING: Chưa có dữ liệu chi nhánh trong Config_Warehouse.');
    }

    var values = configSheet.getDataRange().getValues();
    var headers = values[0].map(function(value) {
      return String(value || '').trim().toUpperCase().replace(/[\s_]+/g, '');
    });
    var warehouseColumn = headers.indexOf('WAREHOUSE');
    var siteColumn = headers.indexOf('SITE');
    var warehouseMJColumn = headers.indexOf('WAREHOUSEMJ');
    var mappings = warehouseFestiveMappings_(true).filter(function(item) {
      return purchaseBranchAllowed_(actor, item.branch);
    });
    var stores = mappings.map(function(item) {
      var row = values.slice(1).find(function(candidate) {
        return String(candidate[headers.indexOf('DEPT')] || '').trim().toUpperCase() === item.branch;
      }) || [];
      return {
        code: item.branch,
        name: item.name,
        warehouse: String(warehouseColumn < 0 ? '' : row[warehouseColumn] || '').trim(),
        site: String(siteColumn < 0 ? '' : row[siteColumn] || '').trim(),
        warehouseMJ: String(warehouseMJColumn < 0 ? '' : row[warehouseMJColumn] || '').trim(),
        festiveWarehouse: item.code
      };
    });
    return { success: true, stores: stores, username: actor.username, canManage: warehouseVoucherIsManager_(actor) };
  } catch (error) {
    return warehouseVoucherErrorResult_(error, 'FESTIVE_STORES_FAILED');
  }
}

function getFestiveWarehouseDashboard(token) {
  var access = getFestiveWarehouseStores(token);
  if (!access.success) return access;
  var stores = access.stores;
  try {
    var festiveStoresByCode = {};
    stores.forEach(function(store) { festiveStoresByCode[store.festiveWarehouse.toUpperCase()] = store; });
    var vouchersById = {};
    var accessibleVouchers = [];
    var voucherWarning = '';
    if (stores.length) {
      try {
        accessibleVouchers = getWarehouseVouchersList(token, 'ALL', 'ALL');
      } catch (voucherError) {
        Logger.log('getFestiveWarehouseDashboard voucher loading warning: ' +
          String(voucherError && voucherError.message || voucherError));
        voucherWarning = 'Danh sách kho đã tải, nhưng không thể tải chứng từ. Vui lòng thử làm mới hoặc liên hệ quản trị viên.';
      }
    }
    accessibleVouchers.forEach(function(voucher) {
      var source = String(voucher.sourceWarehouse || voucher.warehouse || '').trim().toUpperCase();
      var destination = String(voucher.destWarehouse || '').trim().toUpperCase();
      var store = festiveStoresByCode[source] || festiveStoresByCode[destination];
      if (!store) return;
      var key = String(voucher.id || voucher.voucherNumber || voucher.code || '');
      if (!vouchersById[key]) {
        var draft = ['DRAFT', 'RETURNED'].includes(String(voucher.status));
        var owned = access.canManage || (draft && voucher.createdBy === access.username);
        var managed = !!voucher.id && Number(voucher.version) > 0 && !voucher.readOnlyLegacy;
        vouchersById[key] = Object.assign({}, voucher, {
          canEdit: managed && owned && draft && !voucher.reversedFromVoucherId,
          canDelete: managed && owned && !['POSTING','RECOVERY_REQUIRED'].includes(voucher.status),
          festiveWarehouse: store.festiveWarehouse,
          festiveStoreName: store.name,
          festiveBranchCode: store.code
        });
      }
    });

    var vouchers = Object.keys(vouchersById).map(function(key) {
      return vouchersById[key];
    });
    var summary = {
      totalVouchers: vouchers.length,
      imports: 0,
      exports: 0,
      transfers: 0,
      pending: 0,
      totalQuantity: 0
    };
    vouchers.forEach(function(voucher) {
      var type = String(voucher.action || voucher.type || '').toUpperCase();
      if (type === 'IMPORT' || type === 'PNK') summary.imports++;
      else if (type === 'EXPORT' || type === 'PXK') summary.exports++;
      else if (type === 'TRANSFER' || type === 'PCK' || type === 'PDC' ||
          type === 'TRANSFER_OUT' || type === 'TRANSFER_IN') summary.transfers++;
      var status = String(voucher.workflowStatus || voucher.status || '').toUpperCase();
      if (['DRAFT', 'RETURNED', 'PENDING_APPROVAL', 'POSTING', 'RECOVERY_REQUIRED'].includes(status)) {
        summary.pending++;
      }
      summary.totalQuantity += Number(voucher.totalQuantity) || 0;
    });

    // Apps Script cannot return Date objects through google.script.run, including nested lines.
    return JSON.parse(JSON.stringify({
      success: true,
      stores: stores,
      vouchers: vouchers,
      summary: summary,
      voucherWarning: voucherWarning
    }));
  } catch (error) {
    Logger.log('getFestiveWarehouseDashboard error: ' + String(error && error.message || error));
    return { success: true, stores: stores, vouchers: [], summary: {},
      voucherWarning: 'Đã tải kho được cấp quyền nhưng chưa đọc được chứng từ. Vui lòng tải lại.' };
  }
}

function warehouseVoucherErrorResult_(error, fallbackCode) {
  if (error && error.success === false) return error;
  var message = String(error && error.message || error || 'Lỗi không xác định.');
  var match = message.match(/^([A-Z_]+):\s*(.*)$/);
  return purchaseResult_(false, match ? match[1] : fallbackCode, match ? match[2] : message);
}

// Prevents Google Sheets "Cannot delete all non-frozen rows" when deleting the last remaining data rows.
function warehouseSafeDeleteRows_(sheet, startRow, count) {
  if (!sheet || count <= 0) return;
  var frozen = typeof sheet.getFrozenRows === 'function' ? Number(sheet.getFrozenRows() || 0) : 0;
  var maxRows = typeof sheet.getMaxRows === 'function' ? Number(sheet.getMaxRows() || 0) : 0;
  if (maxRows > 0 && (maxRows - count) <= frozen) {
    var needed = frozen + 1 - (maxRows - count);
    if (typeof sheet.insertRowsAfter === 'function') {
      sheet.insertRowsAfter(maxRows, needed);
    } else if (typeof sheet.insertRowAfter === 'function') {
      for (var n = 0; n < needed; n++) sheet.insertRowAfter(maxRows + n);
    }
  }
  if (typeof sheet.deleteRows === 'function') {
    sheet.deleteRows(startRow, count);
  } else {
    for (var r = startRow + count - 1; r >= startRow; r--) {
      sheet.deleteRow(r);
    }
  }
}

// The journal only deletes ERP records with a stable ID. Never match on display numbers.
function deleteFestiveMovementVouchers(token, selection) {
  var lock = LockService.getScriptLock();
  var held = false;
  try {
    var actor = purchaseRequireActor_(token);
    if (!Array.isArray(selection) || !selection.length) throw new Error('Chưa chọn chứng từ.');
    lock.waitLock(10000);
    held = true;
    var ss = getPurchaseSpreadsheet_();
    var sheets = warehouseVoucherRequiredSheets_();
    var mappings = warehouseFestiveMappings_(false);
    var records = warehouseVoucherRows_(sheets.vouchers, 'vouchers');
    var targets = new Map();
    selection.forEach(function(item) {
      var id = String(item && item.id || '').trim();
      if (!id || targets.has(id)) throw new Error('ID chứng từ trống hoặc trùng.');
      targets.set(id, Number(item.version));
    });
    var matches = records.filter(function(v) { return targets.has(String(v.Id)); });
    if (matches.length !== targets.size || new Set(matches.map(function(v) { return String(v.Id); })).size !== targets.size) {
      throw new Error('Không xác định được duy nhất từng phiếu. Hãy tải lại danh sách.');
    }
    matches.forEach(function(v) {
      var source = warehouseResolveAuthorizedWarehouse_(actor, v.SourceBranch, mappings);
      if (!source.isFestive || !['MOVEMENT_JOURNAL','MJ','ADJUSTMENT','IMPORT','EXPORT','TRANSFER','RETURN','STOCKTAKE'].includes(String(v.Type))) {
        throw new Error('Phiếu không thuộc kho Festive.');
      }
      warehouseVoucherRequireBranchAccess_(actor, v, mappings);
      if (Number(v.Version) !== targets.get(String(v.Id))) throw new Error('Phiếu đã thay đổi. Vui lòng tải lại.');
      if (['POSTING','RECOVERY_REQUIRED'].includes(String(v.Status))) throw new Error('Phiếu đang ghi sổ hoặc chờ phục hồi.');
      if (!warehouseVoucherIsManager_(actor) &&
          (String(v.CreatedBy) !== actor.username || !['DRAFT','RETURNED'].includes(String(v.Status)))) {
        throw new Error('Chỉ quản lý được xóa phiếu đã ghi sổ hoặc của người khác.');
      }
    });
    records.forEach(function(v) {
      if (v.ReversedFromVoucherId && targets.has(String(v.Id)) !== targets.has(String(v.ReversedFromVoucherId))) {
        throw new Error('Phải chọn đồng thời phiếu gốc và phiếu đảo.');
      }
    });
    var plan = [];
    function collect(sheet, column, ledger) {
      if (!sheet || sheet.getLastRow() < 2) return;
      var rows = sheet.getRange(2, column, sheet.getLastRow() - 1, 1).getValues();
      var indexes = [];
      rows.forEach(function(row, i) {
        if (targets.has(String(row[0]))) indexes.push(i + 2);
      });
      if (ledger && indexes.length) {
        var branches = sheet.getRange(2, 8, rows.length, 1).getValues();
        indexes.forEach(function(index) {
          warehouseResolveAuthorizedWarehouse_(actor, branches[index - 2][0], mappings);
        });
      }
      if (indexes.length) plan.push({ sheet: sheet, indexes: indexes });
    }
    warehouseLedgerSheetsForScope_(ss, 'ALL').forEach(function(sheet) { collect(sheet, 14, true); });
    collect(fefoAllocationsSheet_(ss, false), 1);
    ['lines','operations','audit'].forEach(function(key) {
      collect(sheets[key], WAREHOUSE_VOUCHER_SHEETS_[key].headers.indexOf('VoucherId') + 1);
    });
    // Headers go last so an interrupted operation can be retried by ID.
    collect(sheets.vouchers, 2);
    plan.forEach(function(step) {
      var indexes = step.indexes;
      for (var i = indexes.length - 1; i >= 0;) {
        var end = indexes[i--], start = end;
        while (i >= 0 && indexes[i] === start - 1) start = indexes[i--];
        warehouseSafeDeleteRows_(step.sheet, start, end - start + 1);
      }
    });
    if (typeof SpreadsheetApp.flush === 'function') SpreadsheetApp.flush();
    return { success: true, count: matches.length };
  } catch (error) {
    return warehouseVoucherErrorResult_(error, 'DELETE_FAILED');
  } finally {
    if (held) lock.releaseLock();
  }
}

function deleteWarehouseVoucher(token, voucherIdOrCode) {
  try {
    var actor = purchaseRequireActor_(token);
    var query = String(voucherIdOrCode || '').trim();
    if (!query) throw new Error('VALIDATION: Mã chứng từ không hợp lệ.');
    var sheets = warehouseVoucherEnsureSheets_(false);
    var deleted = false;
    var deletedNumber = query;

    if (sheets) {
      var vRows = warehouseVoucherRows_(sheets.vouchers, 'vouchers');
      var deletedId = '';
      for (var i = 0; i < vRows.length; i++) {
        var v = vRows[i];
        if (String(v.Id) === query || String(v.VoucherNumber) === query) {
          warehouseVoucherRequireBranchAccess_(actor, v);
          deletedId = String(v.Id || '');
          deletedNumber = String(v.VoucherNumber || query);
          warehouseSafeDeleteRows_(sheets.vouchers, v._row, 1);
          deleted = true;
          break;
        }
      }
      if (deleted) {
        var lRows = warehouseVoucherRows_(sheets.lines, 'lines');
        for (var j = lRows.length - 1; j >= 0; j--) {
          var lineVoucherId = String(lRows[j].VoucherId || '');
          if (lineVoucherId === query || (deletedId && lineVoucherId === deletedId) || lineVoucherId === deletedNumber) {
            warehouseSafeDeleteRows_(sheets.lines, lRows[j]._row, 1);
          }
        }
        try {
          warehouseVoucherAudit_(sheets, actor, { Id: deletedId || query, VoucherNumber: deletedNumber, SourceBranch: actor.store || 'ALL' }, 'DELETE', '', 'DELETED', 'Xóa chứng từ kho', {});
        } catch(e) {}
      }
    }

    var ss = getPurchaseSpreadsheet_();
    warehouseLedgerSheetsForScope_(ss, 'ALL').forEach(function(logSheet) {
      if (logSheet.getLastRow() >= 2) {
        var logData = logSheet.getDataRange().getValues();
        for (var r = logData.length - 1; r >= 1; r--) {
          var rowBranch = String(logData[r][7] || '').trim();
          if (!warehouseActorCanAccessWarehouse_(actor, rowBranch)) continue;
          var note = String(logData[r][9] || '');
          var m = note.match(/^\[([^\]]+)\]/);
          var codeInLog = m ? m[1].trim() : '';
          if (codeInLog === deletedNumber || codeInLog === query) {
            warehouseSafeDeleteRows_(logSheet, r + 1, 1);
            deleted = true;
          }
        }
      }
    });

    if (!deleted) {
      return purchaseResult_(false, 'NOT_FOUND', 'Không tìm thấy chứng từ ' + query + ' để xóa.');
    }
    return purchaseResult_(true, 'OK', 'Đã xóa chứng từ kho ' + deletedNumber + ' thành công.');
  } catch (error) {
    return warehouseVoucherErrorResult_(error, 'DELETE_FAILED');
  }
}

function updateWarehouseVoucherStatusDirect(token, voucherIdOrCode, newStatus, note) {
  try {
    var actor = purchaseRequireActor_(token);
    var query = String(voucherIdOrCode || '').trim();
    var status = String(newStatus || '').toUpperCase().trim();
    if (!query || !status) throw new Error('VALIDATION: Thiếu thông tin chứng từ hoặc trạng thái mới.');
    var sheets = warehouseVoucherEnsureSheets_(false);
    var updated = false;

    if (sheets) {
      var record = warehouseVoucherFind_(sheets, query);
      if (!record) {
        var vRows = warehouseVoucherRows_(sheets.vouchers, 'vouchers');
        for (var i = 0; i < vRows.length; i++) {
          if (String(vRows[i].VoucherNumber) === query) {
            record = vRows[i];
            break;
          }
        }
      }
      if (record) {
        warehouseVoucherRequireBranchAccess_(actor, record);
        var oldStatus = String(record.Status);
        record.Status = status;
        record.Version = Number(record.Version || 1) + 1;
        record.UpdatedBy = actor.username;
        record.UpdatedAt = new Date();
        warehouseVoucherWriteRecord_(sheets.vouchers, 'vouchers', record);
        try {
          warehouseVoucherAudit_(sheets, actor, record, 'STATUS_CHANGE', oldStatus, status, String(note || ''), {});
        } catch(e) {}
        return purchaseResult_(true, 'OK', 'Đã cập nhật trạng thái phiếu ' + record.VoucherNumber + ' sang ' + status, warehouseVoucherRecordToObject_(record, sheets));
      }
    }

    var ss = getPurchaseSpreadsheet_();
    warehouseLedgerSheetsForScope_(ss, 'ALL').forEach(function(logSheet) {
      if (logSheet.getLastRow() >= 2) {
        var logData = logSheet.getDataRange().getValues();
        for (var r = 1; r < logData.length; r++) {
          var rowBranch = String(logData[r][7] || '').trim();
          if (!warehouseActorCanAccessWarehouse_(actor, rowBranch)) continue;
          var n = String(logData[r][9] || '');
          var m = n.match(/^\[([^\]]+)\]/);
          var c = m ? m[1].trim() : '';
          if (c === query) {
            logSheet.getRange(r + 1, 12).setValue(status);
            updated = true;
          }
        }
      }
    });

    if (updated) {
      return purchaseResult_(true, 'OK', 'Đã cập nhật trạng thái chứng từ ' + query + ' thành ' + status);
    }
    return purchaseResult_(false, 'NOT_FOUND', 'Không tìm thấy chứng từ ' + query);
  } catch (error) {
    return warehouseVoucherErrorResult_(error, 'STATUS_UPDATE_FAILED');
  }
}

/**
 * Festive On-hand List API (phân quyền theo tài khoản & phân kho Festive được cấp quyền).
 * Tổng hợp tồn kho chi tiết theo trạng thái:
 * - physical: Tồn vật lý thực tế trên sổ cái kho Festive
 * - reserved: Tồn giữ chỗ (chỉ tính các đơn trạng thái RESERVED theo chuẩn ERP)
 * - available: Tồn khả dụng (physical - reserved)
 * - pendingExport: Số lượng đang chờ xuất (phiếu xuất chưa hoàn thành)
 * - unallocated: Nhu cầu từ các đơn chưa phân bổ/giữ chỗ (tham khảo)
 * - netAvailable: Khả dụng ròng sau chờ xuất (physical - reserved - pendingExport)
 */
function getFestiveOnhandList(token, festiveWarehouse) {
  try {
    var actor = purchaseRequireActor_(token);
    var requestedCode = String(festiveWarehouse || 'ALL').trim().toUpperCase();
    var allAuthorized = (typeof warehouseFestiveMappingsOrEmpty_ === 'function'
      ? warehouseFestiveMappingsOrEmpty_()
      : []
    ).filter(function(item) {
      return purchaseBranchAllowed_(actor, item.branch);
    });

    if (!allAuthorized.length) {
      throw new Error('FORBIDDEN: Tài khoản hiện tại chưa được cấp quyền truy cập kho Festive nào.');
    }

    var targetMappings = [];
    if (!requestedCode || requestedCode === 'ALL') {
      targetMappings = allAuthorized;
    } else {
      var resolved = warehouseResolveAuthorizedFestiveWarehouse_(actor, requestedCode);
      targetMappings = [resolved];
    }

    var ss = getPurchaseSpreadsheet_();
    var items = [];
    var uniqueSkus = {};

    targetMappings.forEach(function(mapping) {
      var whCode = String(mapping.code || '').trim().toUpperCase();
      var whName = String(mapping.name || whCode).trim();
      var branchCode = String(mapping.branch || '').trim().toUpperCase();
      if (!whCode) return;

      var logData = warehouseLedgerDataForScope_(ss, whCode);
      var skuMap = {};

      function ensureSkuEntry(rawCode, name, unit) {
        var codeKey = String(rawCode || '').trim().toUpperCase();
        if (!codeKey) return null;
        if (!skuMap[codeKey]) {
          skuMap[codeKey] = {
            warehouseCode: whCode,
            warehouseName: whName,
            branchCode: branchCode,
            sku: String(rawCode || codeKey).trim(),
            name: String(name || '').trim() || codeKey,
            unit: String(unit || '').trim() || 'PCS',
            physical: 0,
            reserved: 0,
            available: 0,
            pendingExport: 0,
            unallocated: 0,
            netAvailable: 0,
            reservedOrders: [],
            status: 'OUT_OF_STOCK',
            lastUpdated: ''
          };
        } else {
          if ((!skuMap[codeKey].name || skuMap[codeKey].name === codeKey) && name) {
            skuMap[codeKey].name = String(name).trim();
          }
          if ((!skuMap[codeKey].unit || skuMap[codeKey].unit === 'PCS') && unit) {
            skuMap[codeKey].unit = String(unit).trim();
          }
        }
        return skuMap[codeKey];
      }

      if (Array.isArray(logData) && logData.length > 1) {
        for (var i = 1; i < logData.length; i++) {
          var row = logData[i];
          if (String(row[7] || '').trim().toUpperCase() !== whCode) continue;
          var entry = ensureSkuEntry(row[2], row[3], row[4]);
          if (!entry) continue;

          var rowAction = String(row[1] || '').trim().toUpperCase();
          var rowQty = Number(row[5]) || 0;
          var rowStatus = String(row[11] || '').trim().toUpperCase();

          if (rowAction === 'IMPORT' || rowAction === 'RETURN' || rowAction === 'TRANSFER_IN') {
            if (!['CANCELLED', 'REJECTED', 'VOID', 'HỦY', 'ĐÃ HỦY'].includes(rowStatus)) {
              entry.physical += rowQty;
            }
          } else if (['EXPORT', 'XUẤT', 'PXK', 'TRANSFER_OUT'].includes(rowAction)) {
            if (['DONE', 'COMPLETED', 'HOÀN THÀNH', 'POSTED'].includes(rowStatus)) {
              entry.physical -= rowQty;
            } else if (!['CANCELLED', 'REJECTED', 'VOID', 'HỦY', 'ĐÃ HỦY'].includes(rowStatus)) {
              entry.pendingExport += rowQty;
            }
          }

          if (row[0]) {
            try {
              var ts = row[0] instanceof Date ? row[0].toISOString() : String(row[0]);
              if (!entry.lastUpdated || ts > entry.lastUpdated) entry.lastUpdated = ts;
            } catch (e) {}
          }
        }
      }

      if (typeof festiveReadReconciledOrders_ === 'function') {
        try {
          var ledgerRows = Array.isArray(logData) && logData.length > 1 ? logData.slice(1) : [];
          var orders = festiveReadReconciledOrders_(actor, whCode, ledgerRows) || [];
          orders.forEach(function(order) {
            var orderStatus = String(order && order.status || '').trim().toUpperCase();
            if (['CANCELLED', 'COMPLETED', 'DONE', 'DELIVERED', 'HỦY'].includes(orderStatus)) return;
            var fulfillment = order && order.fulfillment ? order.fulfillment : {};
            Object.keys(fulfillment).forEach(function(rawSku) {
              var fLine = fulfillment[rawSku];
              var remaining = Math.max(0, (Number(fLine && fLine.ordered) || 0) - (Number(fLine && fLine.posted) || 0));
              if (!rawSku || remaining <= 0) return;
              var entry = ensureSkuEntry(rawSku, fLine && fLine.name, fLine && fLine.unit);
              if (!entry) return;
              if (orderStatus === 'RESERVED') {
                entry.reserved += remaining;
                if (order.orderNumber && entry.reservedOrders.indexOf(order.orderNumber) === -1) {
                  entry.reservedOrders.push(order.orderNumber);
                }
              } else {
                entry.unallocated += remaining;
              }
            });
          });
        } catch (orderErr) {
          Logger.log('getFestiveOnhandList order reconciliation warning for ' + whCode + ': ' + orderErr);
        }
      }

      Object.keys(skuMap).forEach(function(codeKey) {
        var entry = skuMap[codeKey];
        entry.physical = Number(entry.physical.toFixed(4));
        entry.reserved = Number(entry.reserved.toFixed(4));
        entry.pendingExport = Number(entry.pendingExport.toFixed(4));
        entry.unallocated = Number(entry.unallocated.toFixed(4));
        entry.available = Number((entry.physical - entry.reserved).toFixed(4));
        entry.netAvailable = Number((entry.physical - entry.reserved - entry.pendingExport).toFixed(4));

        if (entry.physical < 0 || entry.available < 0) {
          entry.status = 'NEGATIVE';
        } else if (entry.physical <= 0 && entry.available <= 0) {
          entry.status = 'OUT_OF_STOCK';
        } else if (entry.physical > 0 && entry.available <= 0) {
          entry.status = 'RESERVED_ONLY';
        } else if (entry.available > 0 && entry.available <= 5) {
          entry.status = 'LOW_STOCK';
        } else {
          entry.status = 'AVAILABLE';
        }

        uniqueSkus[codeKey] = true;
        items.push(entry);
      });
    });

    items.sort(function(a, b) {
      if (a.warehouseCode !== b.warehouseCode) return a.warehouseCode.localeCompare(b.warehouseCode);
      return a.sku.localeCompare(b.sku);
    });

    var summary = {
      totalSkus: Object.keys(uniqueSkus).length,
      totalRows: items.length,
      totalPhysical: 0,
      totalReserved: 0,
      totalAvailable: 0,
      totalPendingExport: 0,
      totalUnallocated: 0,
      availableCount: 0,
      lowStockCount: 0,
      reservedOnlyCount: 0,
      outOfStockCount: 0,
      negativeCount: 0
    };

    items.forEach(function(it) {
      summary.totalPhysical += it.physical;
      summary.totalReserved += it.reserved;
      summary.totalAvailable += it.available;
      summary.totalPendingExport += it.pendingExport;
      summary.totalUnallocated += it.unallocated;
      if (it.status === 'AVAILABLE') summary.availableCount += 1;
      else if (it.status === 'LOW_STOCK') summary.lowStockCount += 1;
      else if (it.status === 'RESERVED_ONLY') summary.reservedOnlyCount += 1;
      else if (it.status === 'OUT_OF_STOCK') summary.outOfStockCount += 1;
      else if (it.status === 'NEGATIVE') summary.negativeCount += 1;
    });

    summary.totalPhysical = Number(summary.totalPhysical.toFixed(4));
    summary.totalReserved = Number(summary.totalReserved.toFixed(4));
    summary.totalAvailable = Number(summary.totalAvailable.toFixed(4));
    summary.totalPendingExport = Number(summary.totalPendingExport.toFixed(4));
    summary.totalUnallocated = Number(summary.totalUnallocated.toFixed(4));

    return {
      success: true,
      warehouse: requestedCode || 'ALL',
      username: actor.username,
      canManage: warehouseVoucherIsManager_(actor),
      authorizedWarehouses: allAuthorized.map(function(m) {
        return { code: m.code, name: m.name, branch: m.branch };
      }),
      items: items,
      summary: summary,
      generatedAt: new Date().toISOString()
    };
  } catch (error) {
    return warehouseVoucherErrorResult_(error, 'FESTIVE_ONHAND_LIST_FAILED');
  }
}
