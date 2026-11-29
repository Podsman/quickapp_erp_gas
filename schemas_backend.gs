/**
 * =============================================================================
 * ENTERPRISE SCHEMA REGISTRY & METADATA BACKEND (GOOGLE SHEETS CSDL CHUẨN HÓA)
 * Tham chiếu thiết kế: minh-quang-enterprise/src/schemas
 * Quản lý cấu trúc bảng, khóa chính, tiêu đề chuẩn, kiểu dữ liệu và kiểm tra toàn vẹn
 * =============================================================================
 */

const ERP_SCHEMAS_REGISTRY_ = {
  // --- 1. MASTER DATA ---
  Products: {
    sheetName: 'Query result',
    primaryKey: 'Product ID',
    validation: 'required',
    headers: [
      'Product ID', 'Product Name', 'Inventory Unit Id', 'Product Barcode',
      'Sales Tax Group Id', 'Hanoi Sales Price', 'Hanoi Sales Price Exclude Vat',
      'Hcm Sales Price', 'Hcm Sales Price Exclude Vat', 'Purchasing Status',
      'Purchase Unit Id', 'Category Name', 'Brand Name', 'Vendor ID', 'Vendor Name'
    ]
  },
  Partners: {
    sheetName: 'Partners',
    primaryKey: 'PartnerCode',
    headers: [
      'SchemaVersion', 'PartnerCode', 'PartnerName', 'PartnerType', 'PartnerGroup',
      'TaxId', 'ContactPerson', 'Phone', 'Email', 'Address', 'City',
      'BankAccount', 'BankName', 'PaymentTerms', 'CreditLimit', 'DebtTermDays',
      'AccountCode', 'Status', 'Note', 'CreatedBy', 'CreatedAt', 'UpdatedAt'
    ]
  },
  WarehouseConfig: {
    sheetName: 'Config_Warehouse',
    primaryKey: 'Dept',
    validation: 'prefix',
    headers: ['Details Store', 'Dept', 'Warehouse', 'Site']
  },
  WarehouseLog: {
    sheetName: 'WarehouseLog',
    primaryKey: null,
    headers: [
      'Timestamp', 'Action Type', 'Item Code', 'Item Name', 'Unit', 'Quantity',
      'User', 'Branch', 'Partner', 'Note', 'DeliveryDate', 'Status', 'Nhà Cung Cấp',
      'VoucherId', 'OperationId', 'LedgerLineId'
    ]
  },

  // --- 2. PRODUCTION & BOM ---
  BOM_Config: {
    sheetName: 'BOM_Config',
    primaryKey: null,
    validation: 'prefix',
    headers: ['ParentCode', 'ChildCode', 'Quantity']
  },
  BOM_Header: {
    sheetName: 'BOM_Header',
    primaryKey: 'BomCode',
    headers: [
      'BomCode', 'ProductSku', 'ProductName', 'Version', 'EffectiveFrom',
      'EffectiveTo', 'Status', 'Notes', 'CreatedBy', 'CreatedAt', 'UpdatedAt'
    ]
  },
  BOM_Lines: {
    sheetName: 'BOM_Lines',
    primaryKey: null,
    headers: [
      'BomCode', 'MaterialSku', 'MaterialName', 'MaterialQty', 'Unit',
      'ScrapPercentage', 'Notes'
    ]
  },
  ProductionOrders: {
    sheetName: 'ProductionOrders',
    primaryKey: 'OrderNo',
    headers: [
      'OrderNo', 'OrderDate', 'BomCode', 'ProductSku', 'ProductName',
      'PlannedQty', 'ActualQty', 'Status', 'StartDate', 'CompleteDate',
      'Branch', 'Notes', 'CreatedBy', 'CreatedAt', 'UpdatedAt'
    ]
  },
  ProductionOrderLines: {
    sheetName: 'ProductionOrderLines',
    primaryKey: null,
    headers: [
      'OrderNo', 'MaterialSku', 'MaterialName', 'RequiredQty', 'IssuedQty',
      'Unit', 'Warehouse', 'Notes'
    ]
  },

  // --- 3. TAX & VAT INVOICES ---
  TaxDeclarations: {
    sheetName: 'TaxDeclarations',
    primaryKey: 'DeclarationCode',
    headers: [
      'DeclarationCode', 'TaxType', 'Period', 'Year', 'QuarterOrMonth',
      'SubmissionDate', 'Status', 'RevenueKct', 'Revenue0', 'Revenue5',
      'Tax5', 'Revenue8', 'Tax8', 'Revenue10', 'Tax10', 'TotalTaxPayable',
      'Notes', 'CreatedBy', 'CreatedAt'
    ]
  },
  TaxPayments: {
    sheetName: 'TaxPayments',
    primaryKey: 'PaymentCode',
    headers: [
      'PaymentCode', 'TreasuryItemCode', 'TreasuryItemName', 'Period', 'Amount',
      'PaymentDate', 'PaymentMethod', 'BankAccount', 'ReferenceNo', 'Status',
      'Notes', 'CreatedBy', 'CreatedAt'
    ]
  },
  AccountMappings: {
    sheetName: 'AccountMappings',
    primaryKey: 'AccountCode',
    headers: [
      'AccountCode', 'AccountName', 'NormalSide', 'OpeningBalanceRequired',
      'Active', 'UpdatedBy', 'UpdatedAt'
    ]
  },
  AccountOpeningBalances: {
    sheetName: 'AccountOpeningBalances',
    primaryKey: null,
    headers: [
      'FiscalYear', 'Branch', 'AccountCode', 'OpeningDebit', 'OpeningCredit',
      'Reconciled', 'SourceReference', 'ReconciledBy', 'ReconciledAt',
      'UpdatedBy', 'UpdatedAt'
    ]
  },
  GeneralLedger: {
    sheetName: 'GeneralLedger',
    primaryKey: 'JournalId',
    headers: [
      'SchemaVersion', 'JournalId', 'LineId', 'PostingDate', 'FiscalYear',
      'Period', 'Branch', 'AccountCode', 'Debit', 'Credit', 'SourceType',
      'SourceId', 'Description', 'Status', 'CreatedBy', 'CreatedAt',
      'PostedBy', 'PostedAt'
    ]
  },
  VatInputClassifications: {
    sheetName: 'VatInputClassifications',
    primaryKey: 'InvoiceNumber',
    headers: [
      'PurchaseOrderId', 'InvoiceNumber', 'InvoiceSeries', 'InvoiceDate',
      'VendorTaxId', 'SupplierName', 'Subtotal', 'TaxRate', 'TaxAmount',
      'DeductibleTaxAmount', 'DeductibleStatus', 'NonDeductibleReason',
      'DebitAccount', 'CreditAccount', 'Reconciled', 'ReconciledBy',
      'ReconciledAt', 'CreatedBy', 'CreatedAt'
    ]
  },
  VatCarryForwardBalances: {
    sheetName: 'VatCarryForwardBalances',
    primaryKey: null,
    headers: [
      'FiscalYear', 'Period', 'Branch', 'TaxType', 'OpeningCredit',
      'OpeningDebit', 'AssessedAmount', 'PaidAmount', 'ClosingCredit',
      'ClosingDebit', 'Reconciled', 'SourceReference', 'ReconciledBy',
      'ReconciledAt', 'UpdatedBy', 'UpdatedAt'
    ]
  },
  VatInvoices: {
    sheetName: 'VatInvoices',
    primaryKey: 'InvoiceNo',
    headers: [
      'InvoiceNo', 'Serial', 'InvoiceDate', 'OrderId', 'OrderType', 'BuyerType',
      'CustomerName', 'CompanyName', 'TaxCode', 'Address', 'Email', 'Phone',
      'Subtotal', 'TaxRate', 'TaxAmount', 'TotalAmount', 'Status', 'ProviderStatus',
      'SignedDate', 'ProviderReference', 'TaxBreakdownJson', 'CreatedBy', 'CreatedAt'
    ]
  },
  TaxSchedule: {
    sheetName: 'TaxSchedule',
    primaryKey: 'TaxCode',
    headers: [
      'Country', 'TaxCode', 'TaxGroup', 'TaxName', 'EnglishName',
      'AccountCode', 'AccountNature', 'TreasuryItemCode', 'ChapterCode',
      'DefaultRate', 'LegalBasis', 'Description', 'Status', 'UpdatedBy', 'UpdatedAt'
    ]
  },
  ChartOfAccounts: {
    sheetName: 'ChartOfAccounts',
    primaryKey: 'AccountCode',
    headers: [
      'Country', 'AccountingStandard', 'AccountCode', 'AccountName',
      'AccountNature', 'EnglishName', 'Description', 'Status', 'UpdatedBy', 'UpdatedAt'
    ]
  },
  CurrencyCatalog: {
    sheetName: 'CurrencyCatalog',
    primaryKey: 'CurrencyCode',
    headers: [
      'Country', 'CurrencyCode', 'CurrencyName', 'ExchangeRate',
      'IsFunctional', 'Status', 'UpdatedBy', 'UpdatedAt',
      'CurrencySymbol', 'DecimalDigits', 'RateDate', 'RateSource', 'RateFetchedAt'
    ]
  },
  IncomeTaxBrackets: {
    sheetName: 'IncomeTaxBrackets',
    primaryKey: 'BracketNo',
    headers: [
      'Country', 'BracketNo', 'MonthlyFrom', 'MonthlyTo', 'YearlyFrom', 'YearlyTo',
      'TaxRatePercent', 'Note', 'Status', 'UpdatedBy', 'UpdatedAt'
    ]
  },
  ExciseTaxSchedule: {
    sheetName: 'ExciseTaxSchedule',
    primaryKey: 'ItemCode',
    headers: [
      'Country', 'ItemCode', 'GroupName', 'ItemName', 'Unit',
      'TaxRatePercent', 'LegalBasis', 'Status', 'UpdatedBy', 'UpdatedAt'
    ]
  },
  UnitsOfMeasure: {
    sheetName: 'UnitsOfMeasure',
    primaryKey: 'UnitCode',
    headers: ['Country', 'UnitCode', 'Description', 'Status', 'UpdatedBy', 'UpdatedAt']
  },
  VoucherTypes: {
    sheetName: 'VoucherTypes',
    primaryKey: 'VoucherCode',
    headers: ['Country', 'VoucherCode', 'VoucherName', 'Status', 'UpdatedBy', 'UpdatedAt']
  },
  CostItems: {
    sheetName: 'CostItems',
    primaryKey: 'CostItemCode',
    headers: [
      'Country', 'CostItemCode', 'CostItemName', 'ParentCode',
      'Description', 'Status', 'UpdatedBy', 'UpdatedAt'
    ]
  },
  FixedAssetTypes: {
    sheetName: 'FixedAssetTypes',
    primaryKey: 'AssetTypeCode',
    headers: [
      'Country', 'AssetTypeCode', 'AssetTypeName', 'ParentCode',
      'OriginalCostAccount', 'DepreciationAccount', 'Status', 'UpdatedBy', 'UpdatedAt'
    ]
  },
  CashFlowCategories: {
    sheetName: 'CashFlowCategories',
    primaryKey: 'ItemCode',
    headers: [
      'Country', 'ItemCode', 'ItemName', 'ItemType', 'IsRecurring',
      'Status', 'UpdatedBy', 'UpdatedAt'
    ]
  },

  // --- 4. SYSTEM & CONFIGURATION ---
  Config_System: {
    sheetName: 'Config_System',
    primaryKey: 'ConfigKey',
    headers: ['Category', 'ConfigKey', 'ConfigValue', 'Description', 'UpdatedAt', 'UpdatedBy']
  },
  AuditLog: {
    sheetName: 'AuditLog',
    primaryKey: 'Id',
    headers: ['Id', 'Timestamp', 'User', 'Role', 'Action', 'Module', 'Detail', 'Level', 'ClientIp']
  },
  DataBackups: {
    sheetName: 'DataBackups',
    primaryKey: 'BackupId',
    headers: ['BackupId', 'CreatedAt', 'CreatedBy', 'SheetsCount', 'TotalRows', 'FileUrl', 'Status', 'Notes']
  },
  StoreConfigs: {
    sheetName: 'StoreConfigs',
    primaryKey: 'Username',
    validation: 'prefix',
    headers: ['Username', 'CompanyName', 'Address', 'BranchName', 'MST', 'Hotline', 'FooterText']
  },

  // --- 5. RETAIL POS ---
  RetailPOSSales: {
    sheetName: 'RetailPOSSales',
    primaryKey: 'SaleId',
    headers: [
      'SchemaVersion', 'SaleId', 'BusinessDate', 'Timestamp', 'Branch', 'Warehouse',
      'Register', 'Cashier', 'CustomerName', 'Status', 'Subtotal', 'Discount',
      'Tax', 'GrandTotal', 'PaymentStatus', 'PaymentMethod', 'IdempotencyKey',
      'RequestHash', 'VatRequestJson', 'VatRequestStatus', 'RecoveryMessage',
      'PromotionId', 'VoucherCode', 'PromotionName', 'DiscountCurrency',
      'PromotionDiscount', 'CustomerCode', 'CurrencyCode'
    ]
  },
  RetailPOSReturns: {
    sheetName: 'RetailPOSReturns',
    primaryKey: 'ReturnId',
    headers: [
      'SchemaVersion', 'ReturnId', 'SaleId', 'ReturnDate', 'Branch', 'CustomerCode',
      'CurrencyCode', 'Reason', 'RefundTotal', 'Status', 'IdempotencyKey',
      'RequestHash', 'CreatedBy', 'CreatedAt', 'RefundMethod', 'RefundReference',
      'CompletedBy', 'CompletedAt', 'RejectionReason', 'RecoveryMessage'
    ]
  },
  RetailPOSReturnLines: {
    sheetName: 'RetailPOSReturnLines',
    primaryKey: null,
    headers: [
      'SchemaVersion', 'ReturnId', 'SaleId', 'SaleLineId', 'Sku', 'Name', 'Unit',
      'OriginalQuantity', 'ReturnedQuantity', 'CurrencyCode', 'RefundAmount', 'Restockable'
    ]
  },
  RetailPOSSaleLines: {
    sheetName: 'RetailPOSSaleLines',
    primaryKey: null,
    headers: [
      'SchemaVersion', 'SaleId', 'LineId', 'Sku', 'Name', 'Unit', 'Quantity',
      'UnitPrice', 'LineDiscount', 'BillDiscount', 'TaxRuleId', 'TaxRate',
      'TaxableAmount', 'VatAmount', 'GrossAmount', 'MarketingType',
      'MarketingCampaignId', 'ListUnitPrice', 'PromotionDiscount',
      'MarketingCampaignName'
    ]
  },
  RetailPOSPayments: {
    sheetName: 'RetailPOSPayments',
    primaryKey: 'PaymentId',
    headers: [
      'SchemaVersion', 'PaymentId', 'SaleId', 'Method', 'AmountDue',
      'AmountReceived', 'Change', 'Status', 'RecordedBy', 'RecordedAt', 'Reference'
    ]
  },
  RetailPOSTaxRates: {
    sheetName: 'RetailPOSTaxRates',
    primaryKey: 'RuleId',
    headers: [
      'SchemaVersion', 'RuleId', 'Sku', 'RatePercent', 'EffectiveFrom',
      'EffectiveToExclusive', 'TaxCategory', 'LegalBasis', 'Active',
      'CreatedBy', 'CreatedAt'
    ]
  },
  RetailPOSBranches: {
    sheetName: 'RetailPOSBranches',
    primaryKey: 'Branch',
    headers: ['Branch', 'Warehouse', 'PriceRegion', 'Enabled', 'AllowedRegisters']
  }
};

/**
 * Setup / Initialize standard ERP Schemas sheets with frozen headers & clean styling
 */
function setupSchemasBackend(token) {
  purchaseRequireActor_(token, ['admin', 'superadmin']);
  const ss = getPurchaseSpreadsheet_();
  const initialized = [];

  Object.keys(ERP_SCHEMAS_REGISTRY_).forEach(key => {
    const def = ERP_SCHEMAS_REGISTRY_[key];
    let sheet = ss.getSheetByName(def.sheetName);
    if (!sheet) {
      sheet = ss.insertSheet(def.sheetName);
      sheet.appendRow(def.headers);
      if (typeof sheet.setFrozenRows === 'function') sheet.setFrozenRows(1);
      initialized.push(def.sheetName);
    } else {
      if (sheet.getLastRow() === 0) {
        sheet.appendRow(def.headers);
        if (typeof sheet.setFrozenRows === 'function') sheet.setFrozenRows(1);
        initialized.push(def.sheetName);
      }
    }
  });

  return {
    success: true,
    message: 'Khởi tạo cấu trúc CSDL Schemas thành công',
    initialized: initialized
  };
}

function systemCompareSchemaHeaders_(def, actualHeaders) {
  const mode = (def && def.validation) || 'exact';
  const expected = (def && def.headers) || [];
  const actual = (actualHeaders || []).map(function(header) { return String(header || '').trim(); });
  const allDuplicates = actual.filter(function(header, index) {
    return header && actual.indexOf(header) !== index;
  }).filter(function(header, index, all) { return all.indexOf(header) === index; });
  const duplicateHeaders = mode === 'exact'
    ? allDuplicates
    : allDuplicates.filter(function(header) { return expected.indexOf(header) >= 0; });
  const missingHeaders = expected.filter(function(header) { return actual.indexOf(header) < 0; });
  const extraHeaders = actual.filter(function(header) {
    return header && expected.indexOf(header) < 0;
  });
  const mismatchedPositions = mode === 'required'
    ? []
    : expected.filter(function(header, index) {
        return String(actual[index] || '').trim() !== header;
      });
  const ok = mode === 'exact'
    ? (!missingHeaders.length && !mismatchedPositions.length && !duplicateHeaders.length && !extraHeaders.length)
    : mode === 'prefix'
      ? (!missingHeaders.length && !mismatchedPositions.length && !duplicateHeaders.length)
      : (!missingHeaders.length && !duplicateHeaders.length);
  return {
    ok: ok,
    validation: mode,
    missingHeaders: missingHeaders,
    mismatchedPositions: mismatchedPositions,
    duplicateHeaders: duplicateHeaders,
    extraHeaders: extraHeaders
  };
}

function systemInspectSchemaHeaders(token) {
  purchaseRequireActor_(token, ['admin', 'superadmin', 'accounting', 'accountant', 'manager']);
  const ss = getPurchaseSpreadsheet_();
  const mismatches = [];
  Object.keys(ERP_SCHEMAS_REGISTRY_).forEach(function(key) {
    const def = ERP_SCHEMAS_REGISTRY_[key];
    const sheet = ss.getSheetByName(def.sheetName);
    if (!sheet) {
      mismatches.push({ sheet: def.sheetName, issue: 'MISSING_SHEET', expectedHeaders: def.headers, actualHeaders: [] });
      return;
    }
    if (sheet.getLastRow() === 0) {
      mismatches.push({ sheet: def.sheetName, issue: 'EMPTY_SHEET', expectedHeaders: def.headers, actualHeaders: [] });
      return;
    }
    const actualHeaders = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0]
      .map(function(header) { return String(header || '').trim(); });
    const comparison = systemCompareSchemaHeaders_(def, actualHeaders);
    if (!comparison.ok) {
      mismatches.push({
        sheet: def.sheetName,
        issue: 'HEADER_MISMATCH',
        validation: comparison.validation,
        expectedHeaders: def.headers,
        actualHeaders: actualHeaders,
        missingHeaders: comparison.missingHeaders,
        extraHeaders: comparison.extraHeaders,
        duplicateHeaders: comparison.duplicateHeaders,
        mismatchedPositions: comparison.mismatchedPositions,
        dataRowCount: Math.max(sheet.getLastRow() - 1, 0)
      });
    }
  });
  return { success: true, data: { mismatchCount: mismatches.length, mismatches: mismatches } };
}

function systemRepairEmptySchemaHeaders(token) {
  purchaseRequireActor_(token, ['admin', 'superadmin']);
  const ss = getPurchaseSpreadsheet_();
  const initialized = [];
  const unchanged = [];
  Object.keys(ERP_SCHEMAS_REGISTRY_).forEach(function(key) {
    const def = ERP_SCHEMAS_REGISTRY_[key];
    let sheet = ss.getSheetByName(def.sheetName);
    if (!sheet) {
      sheet = ss.insertSheet(def.sheetName);
      sheet.getRange(1, 1, 1, def.headers.length).setValues([def.headers]);
      sheet.setFrozenRows(1);
      initialized.push(def.sheetName);
    } else if (sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, def.headers.length).setValues([def.headers]);
      sheet.setFrozenRows(1);
      initialized.push(def.sheetName);
    } else {
      unchanged.push(def.sheetName);
    }
  });
  return {
    success: true,
    data: { initialized: initialized, unchanged: unchanged },
    message: 'Đã khởi tạo header cho sheet rỗng; sheet có dữ liệu được giữ nguyên để sửa thủ công.'
  };
}

/**
 * Lấy toàn bộ danh mục Schemas ERP chuẩn hóa
 */
function getErpSchemaRegistry(token) {
  purchaseRequireActor_(token);
  return {
    success: true,
    schemas: ERP_SCHEMAS_REGISTRY_
  };
}
