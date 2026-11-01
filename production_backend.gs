/**
 * =============================================================================
 * ENTERPRISE PRODUCTION & BOM STUDIO BACKEND (QUẢN LÝ SẢN XUẤT & ĐỊNH MỨC)
 * Tham chiếu thiết kế: minh-quang-enterprise/src/production
 * Bao gồm:
 * 1. Quản lý Định Mức BOM Đa Cấp (BOM Studio / Recipe / Formulas)
 * 2. Lệnh Sản Xuất / Đóng Gói / Chế Biến (Production Orders & Work Orders)
 * 3. Hoàn Thành Lệnh Sản Xuất & Tự Động Xuất NVL / Nhập Thành Phẩm (WarehouseLog)
 * 4. Tính Toán Nhu Cầu Vật Tư MRP (Make-to-Order MTO & Make-to-Stock MTS)
 * =============================================================================
 */

const PRODUCTION_ROLES_ = ['admin', 'superadmin', 'manager', 'production', 'warehouse', 'staff'];

function setupProductionBackend(token) {
  purchaseRequireActor_(token, ['admin', 'superadmin']);
  const ss = getPurchaseSpreadsheet_();
  const sheets = [
    {
      name: 'BOM_Header',
      headers: [
        'BomCode', 'ProductSku', 'ProductName', 'Version', 'EffectiveFrom',
        'EffectiveTo', 'Status', 'Notes', 'CreatedBy', 'CreatedAt', 'UpdatedAt'
      ]
    },
    {
      name: 'BOM_Lines',
      headers: [
        'BomCode', 'MaterialSku', 'MaterialName', 'MaterialQty', 'Unit',
        'ScrapPercentage', 'Notes'
      ]
    },
    {
      name: 'ProductionOrders',
      headers: [
        'OrderNo', 'OrderDate', 'BomCode', 'ProductSku', 'ProductName',
        'PlannedQty', 'ActualQty', 'Status', 'StartDate', 'CompleteDate',
        'Branch', 'Notes', 'CreatedBy', 'CreatedAt', 'UpdatedAt'
      ]
    },
    {
      name: 'ProductionOrderLines',
      headers: [
        'OrderNo', 'MaterialSku', 'MaterialName', 'RequiredQty', 'IssuedQty',
        'Unit', 'Warehouse', 'Notes'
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
    message: 'Khởi tạo cấu trúc phân hệ Sản xuất & Định mức BOM thành công.',
    initialized: initialized
  };
}

/**
 * 1. LẤY DANH SÁCH ĐỊNH MỨC BOM (BOM STUDIO)
 */
function productionGetBoms(token, options) {
  purchaseRequireActor_(token);
  const ss = getPurchaseSpreadsheet_();
  const headerSheet = ss.getSheetByName('BOM_Header');
  const lineSheet = ss.getSheetByName('BOM_Lines');
  const opts = options || {};

  // Nếu BOM_Header chưa có dữ liệu, thử đọc từ BOM_Config cũ
  if (!headerSheet || headerSheet.getLastRow() <= 1) {
    const legacySheet = ss.getSheetByName('BOM_Config');
    if (legacySheet && legacySheet.getLastRow() > 1) {
      const legacyData = legacySheet.getDataRange().getValues();
      const bomMap = {};
      for (let i = 1; i < legacyData.length; i++) {
        const p = String(legacyData[i][0] || '').trim();
        const c = String(legacyData[i][1] || '').trim();
        const q = Number(legacyData[i][2] || 1);
        if (!p || !c) continue;
        if (!bomMap[p]) {
          bomMap[p] = {
            bomCode: 'BOM-' + p,
            productSku: p,
            productName: 'Combo / Thành phẩm ' + p,
            version: 'v1.0',
            status: 'ACTIVE',
            lines: []
          };
        }
        bomMap[p].lines.push({
          bomCode: 'BOM-' + p,
          materialSku: c,
          materialName: 'Vật tư ' + c,
          materialQty: q,
          unit: 'PCS',
          scrapPercentage: 0
        });
      }
      return { success: true, data: Object.values(bomMap) };
    }
    return { success: true, data: [] };
  }

  // Đọc dữ liệu từ BOM_Header và BOM_Lines
  const headerValues = headerSheet.getDataRange().getValues();
  const lineValues = lineSheet ? lineSheet.getDataRange().getValues() : [];

  const linesByBom = {};
  for (let j = 1; j < lineValues.length; j++) {
    const row = lineValues[j];
    const bCode = String(row[0] || '').trim();
    if (!bCode) continue;
    if (!linesByBom[bCode]) linesByBom[bCode] = [];
    linesByBom[bCode].push({
      bomCode: bCode,
      materialSku: String(row[1] || '').trim(),
      materialName: String(row[2] || '').trim(),
      materialQty: Number(row[3] || 1),
      unit: String(row[4] || 'PCS').trim(),
      scrapPercentage: Number(row[5] || 0),
      notes: String(row[6] || '').trim()
    });
  }

  const result = [];
  for (let i = 1; i < headerValues.length; i++) {
    const row = headerValues[i];
    const bCode = String(row[0] || '').trim();
    if (!bCode) continue;

    const sku = String(row[1] || '').trim();
    const status = String(row[6] || 'ACTIVE').trim().toUpperCase();

    if (opts.productSku && opts.productSku !== sku) continue;
    if (opts.status && opts.status.toUpperCase() !== status) continue;

    result.push({
      bomCode: bCode,
      productSku: sku,
      productName: String(row[2] || '').trim(),
      version: String(row[3] || 'v1.0').trim(),
      effectiveFrom: row[4] ? String(row[4]).trim() : '',
      effectiveTo: row[5] ? String(row[5]).trim() : '',
      status: status,
      notes: String(row[7] || '').trim(),
      createdBy: String(row[8] || '').trim(),
      createdAt: String(row[9] || '').trim(),
      lines: linesByBom[bCode] || []
    });
  }

  return { success: true, data: result };
}

/**
 * 2. LƯU / CẬP NHẬT ĐỊNH MỨC BOM
 */
function productionSaveBom(token, bomData) {
  const actor = purchaseRequireActor_(token, ['admin', 'superadmin', 'manager', 'production']);
  if (!bomData || !bomData.productSku) {
    throw new Error('Thiếu thông tin mã thành phẩm sản xuất (ProductSku).');
  }
  const lines = Array.isArray(bomData.lines) ? bomData.lines : [];
  if (lines.length === 0) {
    throw new Error('Định mức BOM phải có ít nhất một dòng nguyên vật liệu thành phần.');
  }

  const ss = getPurchaseSpreadsheet_();
  setupProductionBackend(token);
  const headerSheet = ss.getSheetByName('BOM_Header');
  const lineSheet = ss.getSheetByName('BOM_Lines');

  const sku = String(bomData.productSku).trim();
  const bomCode = String(bomData.bomCode || ('BOM-' + sku + '-' + (bomData.version || 'v1.0'))).trim();
  const nowStr = new Date().toISOString();

  // Kiểm tra xem bomCode đã tồn tại chưa
  const headers = headerSheet.getDataRange().getValues();
  let existingIndex = -1;
  for (let i = 1; i < headers.length; i++) {
    if (String(headers[i][0] || '').trim() === bomCode) {
      existingIndex = i + 1;
      break;
    }
  }

  const headerRow = [
    bomCode,
    sku,
    String(bomData.productName || sku).trim(),
    String(bomData.version || 'v1.0').trim(),
    bomData.effectiveFrom || nowStr.split('T')[0],
    bomData.effectiveTo || '',
    String(bomData.status || 'ACTIVE').toUpperCase(),
    String(bomData.notes || '').trim(),
    actor.name || actor.email || 'Admin',
    existingIndex > 0 ? (headers[existingIndex - 1][9] || nowStr) : nowStr,
    nowStr
  ];

  if (existingIndex > 0) {
    headerSheet.getRange(existingIndex, 1, 1, headerRow.length).setValues([headerRow]);
  } else {
    headerSheet.appendRow(headerRow);
  }

  // Xóa các dòng con cũ của bomCode này trong BOM_Lines
  const allLines = lineSheet.getDataRange().getValues();
  for (let k = allLines.length - 1; k >= 1; k--) {
    if (String(allLines[k][0] || '').trim() === bomCode) {
      lineSheet.deleteRow(k + 1);
    }
  }

  // Thêm các dòng con mới vào BOM_Lines
  lines.forEach(line => {
    lineSheet.appendRow([
      bomCode,
      String(line.materialSku || '').trim(),
      String(line.materialName || line.materialSku || '').trim(),
      Number(line.materialQty || line.qty || 1),
      String(line.unit || 'PCS').trim(),
      Number(line.scrapPercentage || 0),
      String(line.notes || '').trim()
    ]);
  });

  // Đồng bộ sang bảng BOM_Config kế thừa nếu có
  try {
    const legacySheet = ss.getSheetByName('BOM_Config');
    if (legacySheet && legacySheet.getLastRow() >= 1) {
      const legData = legacySheet.getDataRange().getValues();
      for (let m = legData.length - 1; m >= 1; m--) {
        if (String(legData[m][0] || '').trim() === sku) {
          legacySheet.deleteRow(m + 1);
        }
      }
      lines.forEach(l => {
        legacySheet.appendRow([sku, String(l.materialSku || '').trim(), Number(l.materialQty || l.qty || 1)]);
      });
    }
  } catch (e) {
    console.warn('Sync to legacy BOM_Config skipped:', e.message);
  }

  return {
    success: true,
    message: 'Đã lưu cấu hình định mức BOM: ' + bomCode,
    bomCode: bomCode
  };
}

/**
 * 3. XÓA ĐỊNH MỨC BOM
 */
function productionDeleteBom(token, bomCode) {
  purchaseRequireActor_(token, ['admin', 'superadmin', 'manager']);
  if (!bomCode) throw new Error('Vui lòng cung cấp mã BOM cần xóa.');

  const ss = getPurchaseSpreadsheet_();
  const headerSheet = ss.getSheetByName('BOM_Header');
  const lineSheet = ss.getSheetByName('BOM_Lines');
  if (!headerSheet) throw new Error('Bảng BOM_Header chưa tồn tại.');

  const code = String(bomCode).trim();
  const headers = headerSheet.getDataRange().getValues();
  for (let i = 1; i < headers.length; i++) {
    if (String(headers[i][0] || '').trim() === code) {
      headerSheet.deleteRow(i + 1);
      break;
    }
  }

  if (lineSheet) {
    const allLines = lineSheet.getDataRange().getValues();
    for (let k = allLines.length - 1; k >= 1; k--) {
      if (String(allLines[k][0] || '').trim() === code) {
        lineSheet.deleteRow(k + 1);
      }
    }
  }

  return { success: true, message: 'Đã xóa định mức BOM: ' + bomCode };
}

/**
 * 4. LẤY DANH SÁCH LỆNH SẢN XUẤT (PRODUCTION ORDERS)
 */
function productionGetOrders(token, options) {
  purchaseRequireActor_(token);
  const ss = getPurchaseSpreadsheet_();
  const orderSheet = ss.getSheetByName('ProductionOrders');
  const lineSheet = ss.getSheetByName('ProductionOrderLines');
  if (!orderSheet || orderSheet.getLastRow() <= 1) {
    return { success: true, data: [] };
  }

  const opts = options || {};
  const orders = orderSheet.getDataRange().getValues();
  const lines = lineSheet ? lineSheet.getDataRange().getValues() : [];

  const linesByOrder = {};
  for (let j = 1; j < lines.length; j++) {
    const oNo = String(lines[j][0] || '').trim();
    if (!oNo) continue;
    if (!linesByOrder[oNo]) linesByOrder[oNo] = [];
    linesByOrder[oNo].push({
      orderNo: oNo,
      materialSku: String(lines[j][1] || '').trim(),
      materialName: String(lines[j][2] || '').trim(),
      requiredQty: Number(lines[j][3] || 0),
      issuedQty: Number(lines[j][4] || 0),
      unit: String(lines[j][5] || 'PCS').trim(),
      warehouse: String(lines[j][6] || '').trim(),
      notes: String(lines[j][7] || '').trim()
    });
  }

  const result = [];
  for (let i = 1; i < orders.length; i++) {
    const row = orders[i];
    const orderNo = String(row[0] || '').trim();
    if (!orderNo) continue;

    const branch = String(row[10] || '').trim();
    const status = String(row[7] || 'DRAFT').trim().toUpperCase();

    if (opts.branch && opts.branch !== 'ALL' && opts.branch !== branch) continue;
    if (opts.status && opts.status.toUpperCase() !== status) continue;

    result.push({
      orderNo: orderNo,
      orderDate: row[1] ? String(row[1]).trim() : '',
      bomCode: String(row[2] || '').trim(),
      productSku: String(row[3] || '').trim(),
      productName: String(row[4] || '').trim(),
      plannedQty: Number(row[5] || 0),
      actualQty: Number(row[6] || 0),
      status: status,
      startDate: row[8] ? String(row[8]).trim() : '',
      completeDate: row[9] ? String(row[9]).trim() : '',
      branch: branch,
      notes: String(row[11] || '').trim(),
      createdBy: String(row[12] || '').trim(),
      createdAt: String(row[13] || '').trim(),
      lines: linesByOrder[orderNo] || []
    });
  }

  return { success: true, data: result };
}

/**
 * 5. TẠO HOẶC CẬP NHẬT LỆNH SẢN XUẤT (PRODUCTION ORDER)
 */
function productionSaveOrder(token, orderData) {
  const actor = purchaseRequireActor_(token, PRODUCTION_ROLES_);
  if (!orderData || !orderData.productSku || !orderData.plannedQty) {
    throw new Error('Thiếu thông tin sản phẩm hoặc số lượng sản xuất kế hoạch.');
  }

  const ss = getPurchaseSpreadsheet_();
  setupProductionBackend(token);
  const orderSheet = ss.getSheetByName('ProductionOrders');
  const lineSheet = ss.getSheetByName('ProductionOrderLines');

  const now = new Date();
  const dateStr = now.toISOString().split('T')[0];
  const orderNo = String(orderData.orderNo || ('LSX-' + Date.now().toString().slice(-6))).trim();
  const plannedQty = Math.max(1, Number(orderData.plannedQty || 1));
  const branch = String(orderData.branch || actor.store || 'RGSTBP').trim();

  // Tìm BOM tương ứng để bóc tách nguyên vật liệu
  const bomResult = productionGetBoms(token, { productSku: orderData.productSku, status: 'ACTIVE' });
  const boms = bomResult.data || [];
  const bom = boms.find(b => b.bomCode === orderData.bomCode) || boms[0];

  const lines = (orderData.lines && orderData.lines.length > 0)
    ? orderData.lines
    : (bom ? bom.lines.map(l => ({
        materialSku: l.materialSku,
        materialName: l.materialName,
        requiredQty: l.materialQty * plannedQty * (1 + (l.scrapPercentage || 0) / 100),
        issuedQty: 0,
        unit: l.unit || 'PCS',
        warehouse: branch,
        notes: ''
      })) : []);

  const existingRows = orderSheet.getDataRange().getValues();
  let existingIndex = -1;
  for (let i = 1; i < existingRows.length; i++) {
    if (String(existingRows[i][0] || '').trim() === orderNo) {
      existingIndex = i + 1;
      break;
    }
  }

  const headerRow = [
    orderNo,
    orderData.orderDate || dateStr,
    bom ? bom.bomCode : (orderData.bomCode || ''),
    String(orderData.productSku).trim(),
    String(orderData.productName || (bom ? bom.productName : orderData.productSku)).trim(),
    plannedQty,
    Number(orderData.actualQty || 0),
    String(orderData.status || 'RELEASED').toUpperCase(),
    orderData.startDate || dateStr,
    orderData.completeDate || '',
    branch,
    String(orderData.notes || '').trim(),
    actor.name || actor.email || 'Admin',
    existingIndex > 0 ? existingRows[existingIndex - 1][13] : now.toISOString(),
    now.toISOString()
  ];

  if (existingIndex > 0) {
    orderSheet.getRange(existingIndex, 1, 1, headerRow.length).setValues([headerRow]);
  } else {
    orderSheet.appendRow(headerRow);
  }

  // Cập nhật chi tiết dòng vật tư
  const allLines = lineSheet.getDataRange().getValues();
  for (let k = allLines.length - 1; k >= 1; k--) {
    if (String(allLines[k][0] || '').trim() === orderNo) {
      lineSheet.deleteRow(k + 1);
    }
  }

  lines.forEach(l => {
    lineSheet.appendRow([
      orderNo,
      String(l.materialSku || '').trim(),
      String(l.materialName || l.materialSku || '').trim(),
      Number(l.requiredQty || 0),
      Number(l.issuedQty || 0),
      String(l.unit || 'PCS').trim(),
      String(l.warehouse || branch).trim(),
      String(l.notes || '').trim()
    ]);
  });

  return {
    success: true,
    message: 'Đã lập lệnh sản xuất: ' + orderNo,
    orderNo: orderNo,
    linesCount: lines.length
  };
}

/**
 * 6. HOÀN THÀNH LỆNH SẢN XUẤT (HOÀN TẤT & KHẤU TRỪ KHO TỰ ĐỘNG)
 * Ghi nhận vào WarehouseLog:
 * - Xuất kho nguyên vật liệu (Action: EXPORT)
 * - Nhập kho thành phẩm (Action: IMPORT)
 */
function productionCompleteOrder(token, orderNo, actualQty) {
  const actor = purchaseRequireActor_(token, PRODUCTION_ROLES_);
  if (!orderNo) throw new Error('Vui lòng cung cấp số lệnh sản xuất.');

  const ss = getPurchaseSpreadsheet_();
  const orderSheet = ss.getSheetByName('ProductionOrders');
  const lineSheet = ss.getSheetByName('ProductionOrderLines');

  if (!orderSheet) throw new Error('Bảng ProductionOrders chưa tồn tại.');

  const code = String(orderNo).trim();
  const orders = orderSheet.getDataRange().getValues();
  let orderRowIdx = -1;
  let order = null;

  for (let i = 1; i < orders.length; i++) {
    if (String(orders[i][0] || '').trim() === code) {
      orderRowIdx = i + 1;
      order = {
        orderNo: code,
        bomCode: orders[i][2],
        productSku: String(orders[i][3] || '').trim(),
        productName: String(orders[i][4] || '').trim(),
        plannedQty: Number(orders[i][5] || 0),
        actualQty: Number(orders[i][6] || 0),
        status: String(orders[i][7] || '').trim().toUpperCase(),
        branch: String(orders[i][10] || '').trim()
      };
      break;
    }
  }

  if (!order) throw new Error('Không tìm thấy lệnh sản xuất: ' + code);
  if (order.status === 'COMPLETED') {
    throw new Error('Lệnh sản xuất ' + code + ' đã được hoàn thành trước đó.');
  }
  if (order.status === 'CANCELLED') {
    throw new Error('Lệnh sản xuất ' + code + ' đã bị hủy, không thể nghiệm thu.');
  }
  const requestedProductionWarehouse = String(order.branch || actor.store || '').trim();
  const configuredProductionBranch = warehouseConfiguredBranches_().find(function(branch) {
    return branch.code === requestedProductionWarehouse.toUpperCase() ||
      branch.name.toUpperCase() === requestedProductionWarehouse.toUpperCase();
  });
  const productionWarehouse = warehouseResolveAuthorizedWarehouse_(
    actor,
    configuredProductionBranch ? configuredProductionBranch.code : requestedProductionWarehouse
  );
  const whSheet = warehouseLedgerSheetForCode_(ss, productionWarehouse.code);

  const finishedQty = Number(actualQty) > 0 ? Number(actualQty) : (order.plannedQty || 1);
  const now = new Date();
  const timeStr = now.toLocaleDateString('vi-VN') + ' ' + now.toLocaleTimeString('vi-VN');
  const dateStr = now.toISOString().split('T')[0];

  // 1. Khấu trừ vật tư từ ProductionOrderLines vào WarehouseLog
  const lines = lineSheet ? lineSheet.getDataRange().getValues() : [];
  let deductedMaterialsCount = 0;

  for (let j = 1; j < lines.length; j++) {
    if (String(lines[j][0] || '').trim() === code) {
      const matSku = String(lines[j][1] || '').trim();
      const matName = String(lines[j][2] || '').trim();
      const reqQty = Number(lines[j][3] || 0);
      const unit = String(lines[j][5] || 'PCS').trim();

      if (matSku && reqQty > 0) {
        // Ghi dòng xuất kho vào WarehouseLog
        whSheet.appendRow([
          timeStr,
          'EXPORT',
          matSku,
          matName,
          unit,
          reqQty,
          actor.name || actor.email || 'Admin',
          productionWarehouse.code,
          'Sản xuất chế biến',
          'Xuất vật tư cho Lệnh sản xuất ' + code,
          dateStr,
          'COMPLETED',
          'Nội bộ'
        ]);
        deductedMaterialsCount++;
      }
    }
  }

  // 2. Nhập kho thành phẩm vào WarehouseLog
  whSheet.appendRow([
    timeStr,
    'IMPORT',
    order.productSku,
    order.productName || order.productSku,
    'PCS',
    finishedQty,
    actor.name || actor.email || 'Admin',
    productionWarehouse.code,
    'Phân xưởng sản xuất',
    'Nhập kho thành phẩm từ Lệnh sản xuất ' + code,
    dateStr,
    'COMPLETED',
    'Nội bộ'
  ]);

  // 3. Cập nhật trạng thái lệnh sản xuất thành COMPLETED
  orderSheet.getRange(orderRowIdx, 7).setValue(finishedQty); // ActualQty
  orderSheet.getRange(orderRowIdx, 8).setValue('COMPLETED'); // Status
  orderSheet.getRange(orderRowIdx, 10).setValue(now.toISOString()); // CompleteDate
  orderSheet.getRange(orderRowIdx, 15).setValue(now.toISOString()); // UpdatedAt

  return {
    success: true,
    message: 'Nghiệm thu hoàn tất lệnh sản xuất ' + code + '. Đã khấu trừ ' + deductedMaterialsCount + ' loại NVL và nhập kho ' + finishedQty + ' thành phẩm.',
    orderNo: code,
    finishedProduct: order.productSku,
    finishedQty: finishedQty
  };
}

/**
 * 7. TÍNH TOÁN NHU CẦU NGUYÊN VẬT LIỆU MRP (MAKE-TO-ORDER & MAKE-TO-STOCK)
 * Tham chiếu chuẩn: minh-quang-enterprise/src/production/mrpPlanning.js
 */
function productionCalculateMrp(token, params) {
  purchaseRequireActor_(token);
  if (!params) throw new Error('Vui lòng cung cấp tham số hoạch định MRP.');

  const mode = String(params.planningMode || 'MTS').toUpperCase();
  let targetProduct = '';
  let targetQty = 0;
  let sourceDoc = '';

  const ss = getPurchaseSpreadsheet_();

  if (mode === 'MTO') {
    const soNo = String(params.salesOrderNo || '').trim();
    if (!soNo) throw new Error('Chế độ Make-to-Order (MTO) yêu cầu chỉ định số đơn đặt hàng (Sales Order).');

    const soSheet = ss.getSheetByName('SalesOrders');
    if (!soSheet || soSheet.getLastRow() <= 1) {
      throw new Error('Không tìm thấy danh sách đơn hàng SalesOrders.');
    }
    const soData = soSheet.getDataRange().getValues();
    let foundOrder = null;
    for (let i = 1; i < soData.length; i++) {
      if (String(soData[i][0] || '').trim() === soNo) {
        foundOrder = {
          orderNo: soNo,
          customer: soData[i][3],
          status: String(soData[i][8] || '').trim().toUpperCase()
        };
        break;
      }
    }
    if (!foundOrder) throw new Error('Không tìm thấy đơn đặt hàng: ' + soNo);
    if (foundOrder.status.includes('CANCEL') || foundOrder.status.includes('HUY')) {
      throw new Error('Đơn đặt hàng ' + soNo + ' đã bị hủy, không thể dùng làm căn cứ MRP.');
    }

    // Đọc sản phẩm từ SalesOrderLines
    const soLineSheet = ss.getSheetByName('SalesOrderLines');
    if (!soLineSheet || soLineSheet.getLastRow() <= 1) {
      throw new Error('Đơn hàng ' + soNo + ' không có dòng sản phẩm chi tiết.');
    }
    const lines = soLineSheet.getDataRange().getValues();
    for (let k = 1; k < lines.length; k++) {
      if (String(lines[k][0] || '').trim() === soNo) {
        targetProduct = String(lines[k][1] || '').trim();
        targetQty = Number(lines[k][3] || 0);
        break;
      }
    }
    if (!targetProduct || targetQty <= 0) {
      throw new Error('Đơn hàng ' + soNo + ' thiếu mã sản phẩm hoặc số lượng đặt hàng hợp lệ.');
    }
    sourceDoc = 'Đơn hàng bán: ' + soNo;
  } else {
    // MTS (Make-to-stock)
    targetProduct = String(params.productSku || '').trim();
    targetQty = Number(params.forecastQty || 0);
    if (!targetProduct || targetQty <= 0) {
      throw new Error('Chế độ Make-to-Stock (MTS) yêu cầu mã sản phẩm và số lượng dự báo lớn hơn 0.');
    }
    sourceDoc = 'Dự báo tồn kho an toàn (MTS)';
  }

  // Tìm BOM khả dụng
  const bomRes = productionGetBoms(token, { productSku: targetProduct, status: 'ACTIVE' });
  const boms = bomRes.data || [];
  if (boms.length === 0) {
    throw new Error('Chưa cấu hình định mức BOM hiệu lực cho thành phẩm: ' + targetProduct);
  }
  const bom = boms[0];

  // Tính tồn kho hiện tại của từng nguyên vật liệu từ WarehouseLog
  const whData = warehouseLedgerDataForScope_(ss, 'ALL');
  const currentStockMap = {};

  for (let w = 1; w < whData.length; w++) {
    const act = String(whData[w][1] || '').trim().toUpperCase();
    const item = String(whData[w][2] || '').trim();
    const q = Number(whData[w][5] || 0);
    if (!item) continue;
    if (!currentStockMap[item]) currentStockMap[item] = 0;
    if (act === 'IMPORT') currentStockMap[item] += q;
    else if (act === 'EXPORT') currentStockMap[item] -= q;
  }

  let shortagesCount = 0;
  const mrpLines = (bom.lines || []).map(l => {
    const unitReq = Number(l.materialQty || 1);
    const scrap = Number(l.scrapPercentage || 0);
    const grossReq = Math.ceil(unitReq * targetQty * (1 + scrap / 100));
    const onHand = currentStockMap[l.materialSku] || 0;
    const netReq = Math.max(0, grossReq - onHand);
    if (netReq > 0) shortagesCount++;

    return {
      materialSku: l.materialSku,
      materialName: l.materialName,
      unit: l.unit || 'PCS',
      bomRatio: unitReq,
      scrapRate: scrap,
      grossRequired: grossReq,
      onHandStock: onHand,
      netShortage: netReq,
      status: netReq > 0 ? 'SHORTAGE' : 'SUFFICIENT'
    };
  });

  return {
    success: true,
    planningMode: mode,
    sourceReference: sourceDoc,
    productSku: targetProduct,
    productName: bom.productName || targetProduct,
    demandQty: targetQty,
    bomCode: bom.bomCode,
    bomVersion: bom.version,
    materialsCount: mrpLines.length,
    shortagesCount: shortagesCount,
    materials: mrpLines
  };
}
