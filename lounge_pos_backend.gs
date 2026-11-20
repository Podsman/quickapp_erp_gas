var LOUNGE_POS_TABLE_CODES_ = [
  'B-01', 'B-02', 'B-03', 'B-04',
  'L-01', 'L-02', 'L-03', 'L-04', 'L-05', 'L-06',
  'VIP-01', 'VIP-02',
  'SV-01', 'SV-02', 'SV-03', 'SV-04',
  'MV-01', 'MV-02'
];
var LOUNGE_POS_TABLE_HEADERS_ = [
  'Store', 'TableCode', 'Status', 'OwnerUsername', 'OrderJson',
  'DraftPrintedAt', 'Revision', 'UpdatedAt'
];
var LOUNGE_POS_TABLE_SHEET_ = 'LoungePOSTables';

function loungePosFailure_(error) {
  var message = String(error && error.message || error || 'Không thể xử lý bàn Lounge.');
  var match = message.match(/^([A-Z_]+):\s*(.*)$/);
  var result = {
    success: false,
    code: match ? match[1] : 'LOUNGE_POS_FAILED',
    message: match ? match[2] : message
  };
  Logger.log('Lounge POS error: ' + message);
  return result;
}

function loungePosContext_(token, requestedStore) {
  var actor = purchaseRequireActor_(String(token || '').trim());
  var store = String(requestedStore || actor.store || '').trim().toUpperCase();
  if (!/^[A-Z0-9_-]{2,30}$/.test(store)) {
    throw new Error('INVALID_STORE: Mã chi nhánh không hợp lệ.');
  }
  if (!purchaseBranchAllowed_(actor, store)) {
    throw new Error('FORBIDDEN: Tài khoản không được phép thao tác tại chi nhánh này.');
  }
  return { actor: actor, store: store };
}

function loungePosWithLock_(callback) {
  var lock = LockService.getScriptLock();
  var acquired = false;
  try {
    lock.waitLock(10000);
    acquired = true;
    return callback();
  } finally {
    if (acquired) lock.releaseLock();
  }
}

function loungePosEnsureSheet_() {
  var spreadsheet = getPurchaseSpreadsheet_();
  var sheet = spreadsheet.getSheetByName(LOUNGE_POS_TABLE_SHEET_);
  if (!sheet) {
    sheet = spreadsheet.insertSheet(LOUNGE_POS_TABLE_SHEET_);
    sheet.appendRow(LOUNGE_POS_TABLE_HEADERS_);
  }
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(LOUNGE_POS_TABLE_HEADERS_);
  }
  if (sheet.getLastColumn() < LOUNGE_POS_TABLE_HEADERS_.length) {
    throw new Error('SCHEMA_MISMATCH: Sheet LoungePOSTables thiếu cột bắt buộc.');
  }
  var headers = sheet.getRange(1, 1, 1, LOUNGE_POS_TABLE_HEADERS_.length).getValues()[0];
  for (var i = 0; i < LOUNGE_POS_TABLE_HEADERS_.length; i++) {
    if (String(headers[i] || '').trim() !== LOUNGE_POS_TABLE_HEADERS_[i]) {
      throw new Error('SCHEMA_MISMATCH: Tiêu đề sheet LoungePOSTables không đúng tại cột ' + (i + 1) + '.');
    }
  }
  return sheet;
}

function loungePosFindRecord_(sheet, store, tableCode) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return null;
  var rows = sheet.getRange(2, 1, lastRow - 1, LOUNGE_POS_TABLE_HEADERS_.length).getValues();
  var found = null;
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i][0] || '').trim().toUpperCase() !== store ||
        String(rows[i][1] || '').trim().toUpperCase() !== tableCode) continue;
    if (found) throw new Error('SCHEMA_MISMATCH: Có nhiều bản ghi cho cùng một bàn Lounge.');
    found = { rowNumber: i + 2, values: rows[i] };
  }
  return found;
}

function loungePosParseRecord_(store, tableCode, record) {
  if (!record) {
    return {
      store: store,
      tableCode: tableCode,
      status: 'available',
      ownerUsername: '',
      order: [],
      draftPrintedAt: '',
      revision: 0,
      updatedAt: ''
    };
  }
  var row = record.values;
  var status = String(row[2] || '').trim();
  if (['available', 'occupied', 'draft_printed'].indexOf(status) === -1) {
    throw new Error('SCHEMA_MISMATCH: Trạng thái bàn Lounge không hợp lệ.');
  }
  var order;
  try {
    order = JSON.parse(String(row[4] || '[]'));
  } catch (error) {
    throw new Error('SCHEMA_MISMATCH: Dữ liệu order của bàn Lounge bị lỗi.');
  }
  if (!Array.isArray(order)) throw new Error('SCHEMA_MISMATCH: Order của bàn Lounge phải là danh sách.');
  return {
    store: store,
    tableCode: tableCode,
    status: status,
    ownerUsername: String(row[3] || ''),
    order: order,
    draftPrintedAt: String(row[5] || ''),
    revision: Number(row[6]) || 0,
    updatedAt: String(row[7] || '')
  };
}

function loungePosValidateTableCode_(tableCode) {
  var code = String(tableCode || '').trim().toUpperCase();
  if (LOUNGE_POS_TABLE_CODES_.indexOf(code) === -1) {
    throw new Error('INVALID_TABLE: Mã bàn Lounge không tồn tại.');
  }
  return code;
}

function loungePosValidateRevision_(revision, record) {
  var expected = Number(revision);
  if (!isFinite(expected) || expected < 0 || Math.floor(expected) !== expected ||
      expected !== record.revision) {
    throw new Error('CONFLICT: Bàn vừa được cập nhật ở thiết bị khác. Hãy tải lại trạng thái bàn.');
  }
}

function loungePosValidateOrder_(order) {
  if (!Array.isArray(order) || order.length > 200) {
    throw new Error('INVALID_ORDER: Danh sách món Lounge không hợp lệ.');
  }
  return order.map(function(line) {
    var item = line && line.item;
    var id = String(item && (item.id || item.code) || '').trim();
    var name = String(item && (item.nameVn || item.nameEn) || '').trim();
    var price = Number(item && item.price);
    var qty = Number(line && line.qty);
    if (!id || id.length > 100 || !name || name.length > 250 ||
        !isFinite(price) || price < 0 || price > 1000000000 ||
        !isFinite(qty) || qty < 1 || qty > 999 || Math.floor(qty) !== qty) {
      throw new Error('INVALID_ORDER: Một hoặc nhiều món Lounge không hợp lệ.');
    }
    return {
      item: {
        id: id,
        code: String(item.code || id).slice(0, 100),
        nameVn: String(item.nameVn || name).slice(0, 250),
        nameEn: String(item.nameEn || '').slice(0, 250),
        category: String(item.category || item.categoryCode || '').slice(0, 150),
        price: price,
        unit: String(item.unit || 'Phần').slice(0, 50),
        barcode: String(item.barcode || '').slice(0, 100),
        recipeId: String(item.recipeId || '').slice(0, 100)
      },
      qty: qty,
      note: String(line.note || '').slice(0, 300)
    };
  });
}

function loungePosWriteRecord_(sheet, rowNumber, record) {
  var values = [[
    record.store,
    record.tableCode,
    record.status,
    record.ownerUsername,
    JSON.stringify(record.order),
    record.draftPrintedAt,
    record.revision,
    record.updatedAt
  ]];
  if (rowNumber) {
    sheet.getRange(rowNumber, 1, 1, values[0].length).setValues(values);
  } else {
    sheet.appendRow(values[0]);
  }
}

function getLoungePosTableStates(token, requestedStore) {
  try {
    var context = loungePosContext_(token, requestedStore);
    return loungePosWithLock_(function() {
      var sheet = loungePosEnsureSheet_();
      var states = LOUNGE_POS_TABLE_CODES_.map(function(tableCode) {
        var found = loungePosFindRecord_(sheet, context.store, tableCode);
        return loungePosParseRecord_(context.store, tableCode, found);
      });
      return {
        success: true,
        store: context.store,
        actorUsername: context.actor.username,
        tables: states
      };
    });
  } catch (error) {
    return loungePosFailure_(error);
  }
}

function claimLoungePosTable(token, payload) {
  try {
    var request = payload || {};
    var context = loungePosContext_(token, request.store);
    var tableCode = loungePosValidateTableCode_(request.tableCode);
    return loungePosWithLock_(function() {
      var sheet = loungePosEnsureSheet_();
      var found = loungePosFindRecord_(sheet, context.store, tableCode);
      var record = loungePosParseRecord_(context.store, tableCode, found);
      if (record.status !== 'available') {
        if (record.ownerUsername.toLowerCase() === context.actor.username.toLowerCase()) {
          return { success: true, record: record };
        }
        return {
          success: false,
          code: 'TABLE_TAKEN',
          message: 'Bàn đang được sử dụng bởi account khác.',
          record: record
        };
      }

      record.status = 'occupied';
      record.ownerUsername = context.actor.username;
      record.order = [];
      record.draftPrintedAt = '';
      record.revision++;
      record.updatedAt = new Date().toISOString();
      loungePosWriteRecord_(sheet, found && found.rowNumber, record);
      return { success: true, record: record };
    });
  } catch (error) {
    return loungePosFailure_(error);
  }
}

function saveLoungePosTableOrder(token, payload) {
  try {
    var request = payload || {};
    var context = loungePosContext_(token, request.store);
    var tableCode = loungePosValidateTableCode_(request.tableCode);
    var order = loungePosValidateOrder_(request.order);
    return loungePosWithLock_(function() {
      var sheet = loungePosEnsureSheet_();
      var found = loungePosFindRecord_(sheet, context.store, tableCode);
      var record = loungePosParseRecord_(context.store, tableCode, found);
      if (!found || record.status === 'available' ||
          record.ownerUsername.toLowerCase() !== context.actor.username.toLowerCase()) {
        throw new Error('FORBIDDEN: Chỉ account đang sở hữu bàn mới được sửa order.');
      }
      loungePosValidateRevision_(request.revision, record);
      record.order = order;
      record.status = 'occupied';
      record.draftPrintedAt = '';
      record.revision++;
      record.updatedAt = new Date().toISOString();
      loungePosWriteRecord_(sheet, found.rowNumber, record);
      return { success: true, record: record };
    });
  } catch (error) {
    return loungePosFailure_(error);
  }
}

function markLoungePosTableDraftPrinted(token, payload) {
  try {
    var request = payload || {};
    var context = loungePosContext_(token, request.store);
    var tableCode = loungePosValidateTableCode_(request.tableCode);
    return loungePosWithLock_(function() {
      var sheet = loungePosEnsureSheet_();
      var found = loungePosFindRecord_(sheet, context.store, tableCode);
      var record = loungePosParseRecord_(context.store, tableCode, found);
      if (!found || record.ownerUsername.toLowerCase() !== context.actor.username.toLowerCase()) {
        throw new Error('FORBIDDEN: Chỉ account đang sở hữu bàn mới được in bill nháp.');
      }
      loungePosValidateRevision_(request.revision, record);
      if (!record.order.length) throw new Error('EMPTY_ORDER: Chưa có món để in bill nháp.');
      record.status = 'draft_printed';
      record.draftPrintedAt = new Date().toISOString();
      record.revision++;
      record.updatedAt = record.draftPrintedAt;
      loungePosWriteRecord_(sheet, found.rowNumber, record);
      return { success: true, record: record };
    });
  } catch (error) {
    return loungePosFailure_(error);
  }
}

function releaseLoungePosTable(token, payload) {
  try {
    var request = payload || {};
    var context = loungePosContext_(token, request.store);
    var tableCode = loungePosValidateTableCode_(request.tableCode);
    return loungePosWithLock_(function() {
      var sheet = loungePosEnsureSheet_();
      var found = loungePosFindRecord_(sheet, context.store, tableCode);
      var record = loungePosParseRecord_(context.store, tableCode, found);
      if (!found || record.ownerUsername.toLowerCase() !== context.actor.username.toLowerCase()) {
        throw new Error('FORBIDDEN: Chỉ account đang sở hữu bàn mới được kết thúc bàn.');
      }
      loungePosValidateRevision_(request.revision, record);
      record.status = 'available';
      record.ownerUsername = '';
      record.order = [];
      record.draftPrintedAt = '';
      record.revision++;
      record.updatedAt = new Date().toISOString();
      loungePosWriteRecord_(sheet, found.rowNumber, record);
      return { success: true, record: record };
    });
  } catch (error) {
    return loungePosFailure_(error);
  }
}
