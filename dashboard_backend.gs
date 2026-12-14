function dashboardKpiResult_(status, value, reason, period, sources, calculatedAt) {
  return {
    status: status,
    value: value === undefined ? null : value,
    reason: reason || '',
    period: period || null,
    sources: sources || [],
    calculatedAt: calculatedAt
  };
}

function dashboardReadSource_(spreadsheet, sourceCache, name, requiredHeaders) {
  if (!Object.prototype.hasOwnProperty.call(sourceCache, name)) {
    var sheet = spreadsheet.getSheetByName(name);
    if (!sheet && name === 'Export') sheet = spreadsheet.getSheetByName('Query result');
    if (!sheet || sheet.getLastRow() === 0 || sheet.getLastColumn() === 0) {
      sourceCache[name] = { ok: false, reason: 'Không tìm thấy bảng đã cấu hình ' + name + '.' };
    } else {
      var values = sheet.getRange(1, 1, sheet.getLastRow(), sheet.getLastColumn()).getValues();
      sourceCache[name] = {
        ok: true,
        headers: values[0].map(function(value) { return String(value || '').trim(); }),
        rows: values.slice(1)
      };
    }
  }
  var source = sourceCache[name];
  if (!source.ok) throw new Error('DASHBOARD_SOURCE_UNAVAILABLE:' + source.reason);
  var missing = (requiredHeaders || []).filter(function(header) {
    return source.headers.indexOf(header) === -1;
  });
  if (missing.length) {
    throw new Error('DASHBOARD_SCHEMA_UNAVAILABLE:' + name + ' thiếu cột: ' + missing.join(', ') + '.');
  }
  return source;
}

function dashboardTimeZone_() {
  return (typeof getSystemTimeZone_ === 'function' ? getSystemTimeZone_() : ((typeof Session !== 'undefined' && Session && typeof Session.getScriptTimeZone === 'function' && Session.getScriptTimeZone()) || (typeof VN_TIMEZONE !== 'undefined' ? VN_TIMEZONE : 'UTC')));
}

function dashboardDateKey_(value) {
  if (value instanceof Date && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, dashboardTimeZone_(), 'yyyy-MM-dd');
  }
  var text = String(value == null ? '' : value).trim().replace(/^'/, '');
  var iso = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) return iso[1] + '-' + ('0' + iso[2]).slice(-2) + '-' + ('0' + iso[3]).slice(-2);
  var dmy = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (dmy) return dmy[3] + '-' + ('0' + dmy[2]).slice(-2) + '-' + ('0' + dmy[1]).slice(-2);
  var parsed = new Date(text);
  return isNaN(parsed.getTime()) ? '' : Utilities.formatDate(parsed, dashboardTimeZone_(), 'yyyy-MM-dd');
}

function dashboardAddDays_(dateKey, offset) {
  var parts = dateKey.split('-').map(Number);
  var date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + offset));
  return date.getUTCFullYear() + '-' +
    ('0' + (date.getUTCMonth() + 1)).slice(-2) + '-' +
    ('0' + date.getUTCDate()).slice(-2);
}

function dashboardPreviousBusinessDay_(dateKey) {
  var candidate = dashboardAddDays_(dateKey, -1);
  while (new Date(candidate + 'T00:00:00Z').getUTCDay() === 0 ||
      new Date(candidate + 'T00:00:00Z').getUTCDay() === 6) {
    candidate = dashboardAddDays_(candidate, -1);
  }
  return candidate;
}

function dashboardNumber_(value, fieldName) {
  if (value === '' || value === null || value === undefined) {
    throw new Error('DASHBOARD_DATA_INVALID: Thiếu giá trị ' + fieldName + '.');
  }
  var number = Number(value);
  if (!isFinite(number)) throw new Error('DASHBOARD_DATA_INVALID: Giá trị ' + fieldName + ' không hợp lệ.');
  return number;
}

function dashboardColumnIndex_(source, candidates) {
  for (var i = 0; i < candidates.length; i++) {
    var index = source.headers.indexOf(candidates[i]);
    if (index !== -1) return index;
  }
  return -1;
}

function getDashboardKpis(token, storeCode) {
  var calculatedAt = new Date().toISOString();
  try {
    var actor = purchaseRequireActor_(token);
    var configuredStores = getStoreListFromConfig_();
    if (!configuredStores) throw new Error('STORE_CONFIGURATION_UNAVAILABLE: Không tải được Config_Warehouse.');
    var authorizedStores = configuredStores.filter(function(store) {
      return warehouseActorCanAccessWarehouse_(actor, store.code);
    });
    if (!authorizedStores.length) throw new Error('FORBIDDEN: Tài khoản không có chi nhánh được cấp quyền.');

    var requestedStore = String(storeCode || actor.store || '').trim().toUpperCase();
    var scope;
    var selectedStore;
    if (!requestedStore || requestedStore === 'ALL') {
      scope = authorizedStores.map(function(store) { return store.code; });
      selectedStore = scope.length === 1 ? scope[0] : 'ALL';
    } else {
      var canonical = configuredStores.find(function(store) { return store.code === requestedStore; });
      if (!canonical || !warehouseActorCanAccessWarehouse_(actor, requestedStore)) {
        throw new Error('FORBIDDEN: Không có quyền xem dữ liệu chi nhánh ' + requestedStore + '.');
      }
      selectedStore = canonical.code;
      scope = [canonical.code];
    }

    var spreadsheet = getPurchaseSpreadsheet_();
    var sourceCache = {};
    var activeTz = dashboardTimeZone_();
    var today = Utilities.formatDate(new Date(), activeTz, 'yyyy-MM-dd');
    var yesterday = dashboardPreviousBusinessDay_(today);
    var period = {
      today: today,
      previousBusinessDay: yesterday,
      trailingSevenStart: dashboardAddDays_(today, -6),
      timeZone: activeTz
    };
    var scopeMap = {};
    scope.forEach(function(code) { scopeMap[code] = true; });
    var metrics = {};

    function metric(name, sources, callback, isEmpty) {
      try {
        var value = callback();
        metrics[name] = dashboardKpiResult_(isEmpty && isEmpty(value) ? 'empty' : 'ready', value, '', period, sources, calculatedAt);
      } catch (error) {
        var message = String(error && error.message || error);
        var unavailable = message.indexOf('DASHBOARD_SOURCE_UNAVAILABLE:') === 0 ||
          message.indexOf('DASHBOARD_SCHEMA_UNAVAILABLE:') === 0;
        metrics[name] = dashboardKpiResult_(
          unavailable ? 'unavailable' : 'error',
          null,
          message.replace(/^DASHBOARD_(?:SOURCE|SCHEMA)_UNAVAILABLE:/, ''),
          period,
          sources,
          calculatedAt
        );
      }
    }

    var invoiceSource = null;
    var invoices = [];
    var invoiceError = '';
    try {
      invoiceSource = dashboardReadSource_(spreadsheet, sourceCache, INVOICE_SHEET || 'InvoiceLog',
        ['Invoice ID', 'Date', 'Store', 'Grand Total', 'Details']);
      var invoiceIndices = {
        id: invoiceSource.headers.indexOf('Invoice ID'),
        date: invoiceSource.headers.indexOf('Date'),
        store: invoiceSource.headers.indexOf('Store'),
        total: invoiceSource.headers.indexOf('Grand Total'),
        details: invoiceSource.headers.indexOf('Details')
      };
      invoiceSource.rows.forEach(function(row) {
        var store = String(row[invoiceIndices.store] || '').trim().toUpperCase();
        if (!scopeMap[store]) return;
        invoices.push({
          id: String(row[invoiceIndices.id] || '').trim(),
          store: store,
          date: dashboardDateKey_(row[invoiceIndices.date]),
          total: dashboardNumber_(row[invoiceIndices.total], 'InvoiceLog.Grand Total'),
          details: row[invoiceIndices.details]
        });
      });
    } catch (error) {
      invoiceError = String(error && error.message || error);
    }

    var orders = [];
    var salesError = '';
    try {
      var salesSource = dashboardReadSource_(spreadsheet, sourceCache, 'SalesOrders',
        ['OrderId', 'OrderDate', 'Branch', 'GrandTotal', 'Status']);
      var orderIndices = {
        id: salesSource.headers.indexOf('OrderId'),
        date: salesSource.headers.indexOf('OrderDate'),
        store: salesSource.headers.indexOf('Branch'),
        total: salesSource.headers.indexOf('GrandTotal'),
        status: salesSource.headers.indexOf('Status')
      };
      salesSource.rows.forEach(function(row) {
        var store = String(row[orderIndices.store] || '').trim().toUpperCase();
        if (!scopeMap[store] || String(row[orderIndices.status] || '').trim().toUpperCase() !== 'COMPLETED') return;
        orders.push({
          id: String(row[orderIndices.id] || '').trim(),
          store: store,
          date: dashboardDateKey_(row[orderIndices.date]),
          total: dashboardNumber_(row[orderIndices.total], 'SalesOrders.GrandTotal')
        });
      });
    } catch (error) {
      salesError = String(error && error.message || error);
    }

    metric('posInvoices', ['InvoiceLog'], function() {
      if (invoiceError) throw new Error(invoiceError);
      return { count: invoices.filter(function(row) { return row.date === today && row.id; }).length };
    }, function(value) { return value.count === 0; });

    metric('revenueTrend', ['InvoiceLog', 'SalesOrders'], function() {
      if (invoiceError) throw new Error(invoiceError);
      if (salesError) throw new Error(salesError);
      var days = [];
      var dayMap = {};
      var byStore = {};
      for (var offset = -6; offset <= 0; offset++) {
        var date = dashboardAddDays_(today, offset);
        dayMap[date] = { date: date, pos: 0, b2b: 0, total: 0 };
        days.push(dayMap[date]);
      }
      invoices.forEach(function(row) {
        if (!dayMap[row.date]) return;
        dayMap[row.date].pos += row.total;
        dayMap[row.date].total += row.total;
        if (!byStore[row.store]) byStore[row.store] = 0;
        if (row.date === today) byStore[row.store] += row.total;
      });
      orders.forEach(function(row) {
        if (!dayMap[row.date]) return;
        dayMap[row.date].b2b += row.total;
        dayMap[row.date].total += row.total;
        if (!byStore[row.store]) byStore[row.store] = 0;
        if (row.date === today) byStore[row.store] += row.total;
      });
      return {
        today: dayMap[today].total,
        previousBusinessDay: dayMap[yesterday].total,
        trailingSevenDays: days,
        byStoreToday: scope.map(function(code) { return { store: code, revenue: byStore[code] || 0 }; })
      };
    }, function(value) { return value.trailingSevenDays.every(function(day) { return day.total === 0; }); });

    metric('branchComparison', ['InvoiceLog', 'SalesOrders', 'Config_Warehouse'], function() {
      if (invoiceError) throw new Error(invoiceError);
      if (salesError) throw new Error(salesError);
      var totals = {};
      scope.forEach(function(code) { totals[code] = 0; });
      invoices.forEach(function(row) { if (row.date === today) totals[row.store] += row.total; });
      orders.forEach(function(row) { if (row.date === today) totals[row.store] += row.total; });
      return { date: today, stores: scope.map(function(code) { return { store: code, revenue: totals[code] }; }) };
    }, function(value) { return value.stores.every(function(store) { return store.revenue === 0; }); });

    var todaySalesLines;
    function getTodaySalesLines() {
      if (todaySalesLines) return todaySalesLines;
      if (invoiceError) throw new Error(invoiceError);
      if (salesError) throw new Error(salesError);
      var lines = [];
      invoices.filter(function(row) { return row.date === today; }).forEach(function(invoice) {
        var parsed;
        try {
          parsed = typeof invoice.details === 'string' ? JSON.parse(invoice.details) : invoice.details;
        } catch (error) {
          throw new Error('DASHBOARD_DATA_INVALID: InvoiceLog.Details không phải JSON hợp lệ.');
        }
        if (!Array.isArray(parsed)) throw new Error('DASHBOARD_DATA_INVALID: InvoiceLog.Details không có danh sách mặt hàng.');
        parsed.forEach(function(item) {
          var code = String(item.code || item.itemNumber || item.sku || '').trim();
          if (!code) throw new Error('DASHBOARD_DATA_INVALID: Chi tiết hóa đơn thiếu mã hàng.');
          lines.push({
            code: code,
            name: String(item.name || item.nameVn || code),
            quantity: dashboardNumber_(item.q !== undefined ? item.q : item.quantity, 'InvoiceLog.Details.quantity'),
            revenue: dashboardNumber_(item.total, 'InvoiceLog.Details.total')
          });
        });
      });
      var lineSource = dashboardReadSource_(spreadsheet, sourceCache, 'SalesOrderLines',
        ['OrderId', 'ItemCode', 'ItemName', 'Quantity', 'TotalAmount']);
      var eligibleOrders = {};
      orders.filter(function(order) { return order.date === today; }).forEach(function(order) { eligibleOrders[order.id] = true; });
      lineSource.rows.forEach(function(row) {
        var orderId = String(row[lineSource.headers.indexOf('OrderId')] || '').trim();
        if (!eligibleOrders[orderId]) return;
        var code = String(row[lineSource.headers.indexOf('ItemCode')] || '').trim();
        if (!code) throw new Error('DASHBOARD_DATA_INVALID: SalesOrderLines thiếu ItemCode.');
        lines.push({
          code: code,
          name: String(row[lineSource.headers.indexOf('ItemName')] || code),
          quantity: dashboardNumber_(row[lineSource.headers.indexOf('Quantity')], 'SalesOrderLines.Quantity'),
          revenue: dashboardNumber_(row[lineSource.headers.indexOf('TotalAmount')], 'SalesOrderLines.TotalAmount')
        });
      });
      todaySalesLines = lines;
      return todaySalesLines;
    }

    metric('bestSellers', ['InvoiceLog', 'SalesOrders', 'SalesOrderLines'], function() {
      var totals = {};
      getTodaySalesLines().forEach(function(line) {
        if (!totals[line.code]) totals[line.code] = { code: line.code, name: line.name, quantity: 0 };
        totals[line.code].quantity += line.quantity;
      });
      return Object.keys(totals).map(function(code) { return totals[code]; })
        .sort(function(a, b) { return b.quantity - a.quantity; }).slice(0, 5);
    }, function(value) { return value.length === 0; });

    metric('grossMargin', ['InvoiceLog', 'SalesOrders', 'SalesOrderLines', 'Export'], function() {
      var lines = getTodaySalesLines();
      if (!lines.length) return { revenue: 0, cost: 0, grossMargin: 0, costCoverage: 0 };
      var products = dashboardReadSource_(spreadsheet, sourceCache, 'Export', []);
      var codeIndex = dashboardColumnIndex_(products, ['i', 'Mã sản phẩm']);
      var costIndex = dashboardColumnIndex_(products, ['wHN', 'Giá vốn']);
      if (codeIndex < 0 || costIndex < 0) throw new Error('DASHBOARD_SCHEMA_UNAVAILABLE: Export thiếu mã hàng hoặc giá vốn.');
      var costs = {};
      products.rows.forEach(function(row) {
        var code = String(row[codeIndex] || '').trim();
        if (code) costs[code] = row[costIndex] === '' ? null : Number(row[costIndex]);
      });
      var revenue = 0;
      var cost = 0;
      var matched = 0;
      var quantity = 0;
      lines.forEach(function(line) {
        revenue += line.revenue;
        quantity += line.quantity;
        if (Object.prototype.hasOwnProperty.call(costs, line.code) && isFinite(costs[line.code]) && costs[line.code] >= 0) {
          cost += costs[line.code] * line.quantity;
          matched += line.quantity;
        }
      });
      var coverage = quantity > 0 ? matched / quantity : 1;
      if (coverage < 1) {
        throw new Error('DASHBOARD_DATA_INVALID: Thiếu giá vốn cho một hoặc nhiều mặt hàng; độ bao phủ ' +
          Math.round(coverage * 100) + '%.');
      }
      return { revenue: revenue, cost: cost, grossMargin: revenue - cost, costCoverage: quantity > 0 ? 1 : 0 };
    }, function(value) { return value.revenue === 0 && value.cost === 0; });

    metric('cashBook', ['CashBook'], function() {
      var source = dashboardReadSource_(spreadsheet, sourceCache, 'CashBook',
        ['Date', 'ReceiptAmount', 'PaymentAmount', 'Balance', 'Branch']);
      var indices = {
        date: source.headers.indexOf('Date'),
        receipt: source.headers.indexOf('ReceiptAmount'),
        payment: source.headers.indexOf('PaymentAmount'),
        balance: source.headers.indexOf('Balance'),
        branch: source.headers.indexOf('Branch')
      };
      var balances = {};
      var receipts = 0;
      var payments = 0;
      source.rows.forEach(function(row) {
        var branch = String(row[indices.branch] || '').trim().toUpperCase();
        if (!scopeMap[branch]) return;
        balances[branch] = dashboardNumber_(row[indices.balance], 'CashBook.Balance');
        if (dashboardDateKey_(row[indices.date]) === today) {
          receipts += dashboardNumber_(row[indices.receipt], 'CashBook.ReceiptAmount');
          payments += dashboardNumber_(row[indices.payment], 'CashBook.PaymentAmount');
        }
      });
      return {
        closingBalance: Object.keys(balances).reduce(function(sum, branch) { return sum + balances[branch]; }, 0),
        receiptsToday: receipts,
        paymentsToday: payments
      };
    }, function(value) { return value.closingBalance === 0 && value.receiptsToday === 0 && value.paymentsToday === 0; });

    metric('fefo', ['FEFO_Inventory'], function() {
      var source = dashboardReadSource_(spreadsheet, sourceCache, 'FEFO_Inventory',
        ['Mã Kho Lưu Trữ', 'Hạn Sử Dụng (HSD)', 'Số Lượng Tồn Lô', 'Trạng Thái']);
      var counts = { expiringWithin30Days: 0, expiringWithin60Days: 0 };
      source.rows.forEach(function(row) {
        var branch = String(row[source.headers.indexOf('Mã Kho Lưu Trữ')] || '').trim().toUpperCase();
        if (!scopeMap[branch] || String(row[source.headers.indexOf('Trạng Thái')] || 'ACTIVE').trim().toUpperCase() !== 'ACTIVE') return;
        var expiry = dashboardDateKey_(row[source.headers.indexOf('Hạn Sử Dụng (HSD)')]);
        if (!expiry) throw new Error('DASHBOARD_DATA_INVALID: FEFO_Inventory có hạn sử dụng không hợp lệ.');
        var quantity = dashboardNumber_(row[source.headers.indexOf('Số Lượng Tồn Lô')], 'FEFO_Inventory.Số Lượng Tồn Lô');
        if (quantity <= 0 || expiry < today) return;
        if (expiry <= dashboardAddDays_(today, 30)) counts.expiringWithin30Days++;
        if (expiry <= dashboardAddDays_(today, 60)) counts.expiringWithin60Days++;
      });
      return counts;
    }, function(value) { return value.expiringWithin30Days === 0 && value.expiringWithin60Days === 0; });

    var inventoryItems;
    function getInventoryItems() {
      if (inventoryItems) return inventoryItems;
      var source = dashboardReadSource_(spreadsheet, sourceCache, 'WarehouseLog',
        ['Timestamp', 'Action Type', 'Item Code', 'Item Name', 'Quantity', 'Branch', 'Status']);
      var items = {};
      source.rows.forEach(function(row) {
        var branch = String(row[source.headers.indexOf('Branch')] || '').trim().toUpperCase();
        var code = String(row[source.headers.indexOf('Item Code')] || '').trim();
        if (!scopeMap[branch] || !code) return;
        var action = String(row[source.headers.indexOf('Action Type')] || '').trim().toUpperCase();
        var status = String(row[source.headers.indexOf('Status')] || '').trim().toUpperCase();
        var isPosted = ['DONE', 'COMPLETED', 'HOÀN THÀNH', 'POSTED'].indexOf(status) !== -1;
        if (!isPosted) return;
        var isImport = ['IMPORT', 'RETURN', 'NHẬP', 'TRANSFER_IN'].indexOf(action) !== -1;
        var isExport = ['EXPORT', 'XUẤT', 'TRANSFER_OUT'].indexOf(action) !== -1;
        if (!isImport && !isExport) return;
        var key = branch + '|' + code;
        if (!items[key]) items[key] = { branch: branch, code: code, name: String(row[source.headers.indexOf('Item Name')] || code), quantity: 0, lastMovement: '' };
        var item = items[key];
        var date = dashboardDateKey_(row[source.headers.indexOf('Timestamp')]);
        if (!date) throw new Error('DASHBOARD_DATA_INVALID: WarehouseLog có ngày giao dịch không hợp lệ.');
        if (!item.lastMovement || date > item.lastMovement) item.lastMovement = date;
        var quantity = dashboardNumber_(row[source.headers.indexOf('Quantity')], 'WarehouseLog.Quantity');
        if (quantity <= 0) throw new Error('DASHBOARD_DATA_INVALID: WarehouseLog.Quantity phải lớn hơn 0.');
        if (isImport) item.quantity += quantity;
        else item.quantity -= quantity;
      });
      inventoryItems = Object.keys(items).map(function(key) { return items[key]; });
      return inventoryItems;
    }

    metric('inventory', ['WarehouseLog'], function() {
      var items = getInventoryItems().filter(function(item) { return item.quantity > 0; });
      return { itemCount: items.length, totalOnHand: items.reduce(function(sum, item) { return sum + item.quantity; }, 0) };
    }, function(value) { return value.itemCount === 0; });

    metric('slowInventory', ['WarehouseLog', 'Export'], function() {
      var source = dashboardReadSource_(spreadsheet, sourceCache, 'Export', []);
      var codeIndex = dashboardColumnIndex_(source, ['i', 'Mã sản phẩm']);
      var costIndex = dashboardColumnIndex_(source, ['wHN', 'Giá vốn']);
      if (codeIndex < 0 || costIndex < 0) throw new Error('DASHBOARD_SCHEMA_UNAVAILABLE: Export thiếu mã hàng hoặc giá vốn.');
      var costs = {};
      source.rows.forEach(function(row) {
        var code = String(row[codeIndex] || '').trim();
        if (code) costs[code] = row[costIndex] === '' ? null : Number(row[costIndex]);
      });
      var cutoff = dashboardAddDays_(today, -60);
      var slow = getInventoryItems().filter(function(item) {
        return item.quantity > 0 && (!item.lastMovement || item.lastMovement < cutoff);
      });
      if (slow.some(function(item) { return !Object.prototype.hasOwnProperty.call(costs, item.code) || !isFinite(costs[item.code]) || costs[item.code] < 0; })) {
        throw new Error('DASHBOARD_DATA_INVALID: Thiếu giá vốn thực tế cho mặt hàng tồn chậm.');
      }
      return {
        itemCount: slow.length,
        inventoryValue: slow.reduce(function(sum, item) { return sum + item.quantity * costs[item.code]; }, 0)
      };
    }, function(value) { return value.itemCount === 0; });

    metric('dailyPnl', ['InvoiceLog', 'SalesOrders', 'SalesOrderLines', 'Export', 'AccountingPayments'], function() {
      dashboardReadSource_(spreadsheet, sourceCache, 'AccountingPayments', ['Date', 'Amount', 'Status']);
      throw new Error('DASHBOARD_SCHEMA_UNAVAILABLE: AccountingPayments không có mã chi nhánh; chưa thể xác nhận chi phí theo cửa hàng.');
    });
    metric('minMax', ['Min/Max planning inputs'], function() {
      throw new Error('DASHBOARD_SOURCE_UNAVAILABLE: Chưa có nguồn Min/Max chuẩn hóa với tồn kho và ngưỡng kế hoạch theo cửa hàng.');
    });
    metric('foodSafety', ['FoodSafetyLog'], function() {
      throw new Error('DASHBOARD_SCHEMA_UNAVAILABLE: Chưa xác minh được cấu trúc bản ghi Step 1/2/3 theo ngày và chi nhánh.');
    });
    metric('detention', ['Detention data source'], function() {
      throw new Error('DASHBOARD_SOURCE_UNAVAILABLE: Nguồn Detention chưa được xác minh có tồn kho và doanh số riêng theo cửa hàng.');
    });

    return {
      success: true,
      store: selectedStore,
      stores: scope,
      calculatedAt: calculatedAt,
      period: period,
      kpis: metrics
    };
  } catch (error) {
    Logger.log('getDashboardKpis error: ' + String(error && error.message || error));
    return { success: false, error: String(error && error.message || error) };
  }
}
