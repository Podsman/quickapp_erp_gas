/**
 * Multi-Country ERP Metadata & Schema Registry
 * Drives Cloud PostgreSQL/Memory storage provisioning, dynamic tax returns,
 * dynamic table schemas, and Onboarding/Settings/Accounting UI rendering without hardcoding.
 */

const { AU_TAX_CODE_DEFAULTS } = require('./auTaxRuleEngine.cjs');
const { EU_MEMBER_VAT_MATRIX } = require('./euVatCompliance.cjs');
const invoiceCountryPreset = require('../../invoice_country_presets.gs');

function deepCloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function isPlainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function deepMergeSchema(target, patch) {
  if (!isPlainObject(patch)) return deepCloneJson(target);
  const out = isPlainObject(target) ? deepCloneJson(target) : {};
  for (const [key, val] of Object.entries(patch)) {
    if (isPlainObject(val) && isPlainObject(out[key])) {
      out[key] = deepMergeSchema(out[key], val);
    } else if (Array.isArray(val)) {
      out[key] = deepCloneJson(val);
    } else if (val !== undefined) {
      out[key] = val;
    }
  }
  return out;
}

function normalizeCountryCode(rawCode) {
  const code = String(rawCode || '').trim().toUpperCase();
  if (!code || code === 'VIETNAM' || code === 'VIỆT NAM') return code ? 'VN' : 'VN';
  return code.replace(/[^A-Z0-9_-]+/g, '_').slice(0, 10) || 'OTHER';
}

const COMMON_GLOBAL_TIMEZONES = [
  { value: 'AUTO', label: 'Tự động theo múi giờ thiết bị hiện tại' },
  { value: 'Asia/Ho_Chi_Minh', label: 'Asia/Ho_Chi_Minh (Việt Nam, UTC+7)' },
  { value: 'Australia/Sydney', label: 'Australia/Sydney (Úc, UTC+10/+11)' },
  { value: 'Australia/Melbourne', label: 'Australia/Melbourne (Úc, UTC+10/+11)' },
  { value: 'Australia/Perth', label: 'Australia/Perth (Úc, UTC+8)' },
  { value: 'Asia/Singapore', label: 'Asia/Singapore (Singapore, UTC+8)' },
  { value: 'Asia/Tokyo', label: 'Asia/Tokyo (Nhật Bản, UTC+9)' },
  { value: 'Europe/London', label: 'Europe/London (Anh, UTC+0/+1)' },
  { value: 'Europe/Paris', label: 'Europe/Paris (Pháp/EU, UTC+1/+2)' },
  { value: 'Europe/Berlin', label: 'Europe/Berlin (Đức/EU, UTC+1/+2)' },
  { value: 'Europe/Moscow', label: 'Europe/Moscow (Nga, UTC+3)' },
  { value: 'America/New_York', label: 'America/New_York (Mỹ - Eastern, UTC-5/-4)' },
  { value: 'America/Los_Angeles', label: 'America/Los_Angeles (Mỹ - Pacific, UTC-8/-7)' },
  { value: 'America/Toronto', label: 'America/Toronto (Canada - Eastern, UTC-5/-4)' },
  { value: 'UTC', label: 'UTC (Giờ quốc tế, UTC+0)' }
];

const BUILTIN_CURRENCY_BY_COUNTRY = {
  VN: 'VND',
  AU: 'AUD',
  US: 'USD',
  EU: 'EUR',
  DE: 'EUR',
  FR: 'EUR',
  IT: 'EUR',
  ES: 'EUR',
  NL: 'EUR',
  GB: 'GBP',
  SG: 'SGD',
  JP: 'JPY',
  RU: 'RUB',
  CA: 'CAD'
};

const BUILTIN_COUNTRY_SCHEMAS = {
  VN: {
    countryCode: 'VN',
    name: 'Việt Nam (VN) — Chuẩn Thông tư 99/200/133, Luật Thuế GTGT/TNDN/TNCN & NĐ 123',
    shortName: 'Việt Nam (VN)',
    status: 'READY',
    badgeLabel: 'VN • Pháp luật hiện hành',
    policyTitle: 'Đang áp dụng chuẩn pháp luật Việt Nam (VN)',
    policyDescription: 'Tự động áp dụng Hệ thống tài khoản 137+ TK, Bảng thuế/phí TT99/TT200/TT133, Biểu thuế TNCN, TTĐB, Tiểu mục NSNN TT324/TT80 và Danh mục vận hành VN.',
    applyPresetLabel: 'Áp dụng chuẩn Việt Nam',
    taxEngine: 'VN_VAT_CIT_PIT',
    einvoiceStandard: 'ND123_TT78',
    defaults: {
      functionalCurrency: 'VND',
      reportingCurrency: 'USD',
      fxSource: 'VIETCOMBANK',
      dateFormat: 'DD/MM/YYYY',
      fiscalYearStartMonth: 1,
      fiscalYearLabel: '1 Jan – 31 Dec',
      defaultTimeZone: 'Asia/Ho_Chi_Minh',
      accountingStandard: 'TT99',
      defaultTaxRate: '8',
      einvoiceStandard: 'ND123_TT78',
      einvoiceProvider: 'gdt_tvan',
      certProvider: 'NEAC-CA',
      returnType: 'VN_VAT_01',
      returnMethod: 'DEDUCTION',
      cashDenominations: [500000, 200000, 100000, 50000, 20000, 10000, 5000, 2000, 1000],
      accountRoles: {
        cash: '111',
        cashDetail: '1111',
        bank: '112',
        bankDetail: '1121',
        receivable: '131',
        payable: '331',
        revenue: '5111',
        cogs: '632',
        opex: '6422',
        advance: '141',
        otherIncome: '711',
        equity: '411',
        standardBadge: 'CSDL Thực • TT99 / TT200',
        cashBookFormBadge: 'Mẫu S01-DN (TT200)'
      }
    },
    onboardingSchema: {
      selectLabel: 'Việt Nam (VN) — Chuẩn Thông tư 99/200/133, Luật Thuế GTGT/TNDN/TNCN & NĐ 123',
      taxIdField: {
        label: 'Mã số thuế',
        placeholder: '0312345678',
        lookupLabel: 'Tra cứu MST',
        lookupSupported: true,
        required: false,
        pattern: '^\\d{10}(-\\d{3})?$',
        errorMessage: 'Mã số thuế Việt Nam gồm 10 hoặc 13 chữ số.'
      },
      placeholders: {
        companyName: 'Công ty TNHH Thương mại Dịch vụ ABC',
        email: 'ketoan@congty.vn',
        address: 'Số 123 Nguyễn Huệ, Quận 1, TP. Hồ Chí Minh',
        phone: '02838123456',
        legalRep: 'Nguyễn Văn A',
        storeName: 'Chi nhánh Trung tâm',
        deptCode: 'MAIN',
        warehouseCode: 'WH-MAIN',
        siteCode: 'SITE-MAIN'
      },
      summaryHtml: '<strong>Chuẩn Việt Nam (VN):</strong> Tự động áp dụng Biểu thuế TNCN 5 bậc, Thuế TTĐB, Hệ thống tài khoản 137+ TK (133, 33311, 3334, 3335, 33381, 33382, 3339, 338x, 821...), Tiểu mục NSNN (TT 324/TT 80), VAT (KCT/0%/5%/8%/10%), Đơn vị tính, Chứng từ, Khoản mục chi phí, Loại TSCĐ, Mã mục thu chi và Danh sách loại tiền.',
      accountingStandardOptions: [
        { value: 'TT99', label: 'Thông tư 99/2025/TT-BTC (Hiện hành)' },
        { value: 'TT200', label: 'Thông tư 200/2014/TT-BTC' },
        { value: 'TT133', label: 'Thông tư 133/2016/TT-BTC (SME)' }
      ],
      taxRateLabel: 'Thuế suất GTGT mặc định',
      taxRateOptions: [
        { value: '8', label: '8% (Giảm thuế theo Nghị định)' },
        { value: '10', label: '10% (Phổ thông)' },
        { value: '5', label: '5%' },
        { value: '0', label: '0%' },
        { value: 'KCT', label: 'Không chịu thuế (KCT)' }
      ],
      einvoiceProviderLabel: 'Nhà cung cấp HĐĐT (NĐ 123/NĐ 70)',
      einvoiceProviderOptions: [
        { value: 'GDT_TVAN', label: 'Cổng T-VAN chuẩn Tổng cục Thuế' },
        { value: 'VNPT', label: 'VNPT-Invoice' },
        { value: 'VIETTEL', label: 'Viettel S-Invoice' },
        { value: 'BKAV', label: 'BKAV eHoadon' },
        { value: 'NONE', label: 'Chưa kết nối / Cấu hình sau' }
      ],
      statutoryPanelTitle: 'Cấu hình Thuế & Hóa đơn điện tử Việt Nam (TT 99 / NĐ 123 / TT 80)',
      statutoryPanelBadge: 'Năm tài chính 1 Jan – 31 Dec',
      statutoryPanelHint: 'Tự động áp dụng tờ khai Mẫu 01/GTGT, tiểu mục kho bạc TT 324/2016 & TT 80/2021, biểu thuế TNCN 5 bậc và hệ thống tài khoản doanh nghiệp.',
      statutoryFields: [
        {
          key: 'taxFilingMethod',
          label: 'Phương pháp tính thuế GTGT',
          type: 'select',
          defaultValue: 'DEDUCTION',
          options: [
            { value: 'DEDUCTION', label: 'Phương pháp khấu trừ (Mẫu 01/GTGT — TK 133 / 3331)' },
            { value: 'DIRECT', label: 'Phương pháp trực tiếp trên doanh thu (Mẫu 04/GTGT)' }
          ]
        },
        {
          key: 'reportingFrequency',
          label: 'Kỳ kê khai thuế GTGT / TNCN',
          type: 'select',
          defaultValue: 'QUARTERLY',
          options: [
            { value: 'QUARTERLY', label: 'Theo Quý (SME / Doanh thu <= 50 tỷ)' },
            { value: 'MONTHLY', label: 'Theo Tháng' }
          ]
        },
        {
          key: 'einvoiceCircular',
          label: 'Chuẩn hóa đơn điện tử',
          type: 'select',
          defaultValue: 'ND123_TT78',
          options: [
            { value: 'ND123_TT78', label: 'Nghị định 123/2020 & Thông tư 78/2021 (Có mã CQT)' },
            { value: 'ND123_NO_CODE', label: 'HĐĐT không có mã cơ quan thuế' }
          ]
        },
        {
          key: 'invoiceSeriesDefault',
          label: 'Ký hiệu hóa đơn mặc định',
          type: 'text',
          defaultValue: '',
          placeholder: 'Ví dụ: 1C26TAA'
        }
      ]
    },
    settingsSchema: {
      accountingTabTitle: 'Tham số kế toán Thông tư 99/2025/TT-BTC',
      showTt99ConversionBanner: true,
      vatRateLabel: 'Thuế suất GTGT mặc định (%)',
      exciseSubtabLabel: 'Tiêu Thụ Đặc Biệt',
      einvoiceFormLabel: 'Mẫu số hóa đơn',
      einvoiceSeriesLabel: 'Ký hiệu hóa đơn',
      fxSourceOptions: [
        { value: '', label: '-- Chưa cấu hình --' },
        { value: 'VIETCOMBANK', label: 'Ngân hàng TMCP Ngoại thương Việt Nam (Vietcombank)' },
        { value: 'FRANKFURTER', label: 'Frankfurter (Tỷ giá tham khảo quốc tế)' }
      ],
      certProviderOptions: [
        { value: '', label: '-- Để trống --' },
        { value: 'NEAC-CA', label: 'NEAC / Remote Cloud CA' },
        { value: 'VNPT-CA', label: 'VNPT-CA (VNPT SmartCA)' },
        { value: 'VIETTEL-CA', label: 'Viettel-CA (Viettel MySign)' },
        { value: 'BKAV-CA', label: 'BKAV-CA (Bkav Remote Signing)' }
      ]
    },
    tableSchemas: {
      tax_schedule: {
        tabLabel: 'Bảng Thuế, Phí & TK Ngân Sách',
        searchPlaceholder: 'Tìm mã thuế, số TK (33311, 3383...), căn cứ pháp lý...',
        groupFilterOptions: [
          { value: 'ALL', label: 'Tất cả nhóm thuế / phí' },
          { value: 'VAT_RATE', label: 'Thuế suất GTGT (KCT-10%)' },
          { value: 'VAT_INPUT', label: 'GTGT được khấu trừ (133)' },
          { value: 'VAT_OUTPUT', label: 'GTGT phải nộp (3331)' },
          { value: 'CIT', label: 'Thuế TNDN (3334 / 821)' },
          { value: 'PIT', label: 'Thuế TNCN (3335)' },
          { value: 'PAYROLL_FEE', label: 'BHXH / BHYT / BHTN / KPCĐ (338)' },
          { value: 'FEES_CHARGES', label: 'Phí, Lệ phí, Môn bài, BVMT' }
        ],
        formFields: {
          codePlaceholder: 'VAT-10',
          namePlaceholder: 'Thuế GTGT đầu ra',
          accountPlaceholder: '33311',
          ratePlaceholder: '10%',
          subItemLabel: 'Tiểu mục NSNN',
          subItemPlaceholder: '1701',
          authorityLabel: 'Chương / Cơ quan',
          legalBasisPlaceholder: 'NĐ 123/2020 & TT 80/2021'
        },
        columns: [
          { key: 'stt', label: 'STT', align: 'center', widthClass: 'w-10', mono: true },
          { key: 'taxCode', label: 'Mã thuế', align: 'left', widthClass: 'w-24', mono: true, tone: 'emerald' },
          { key: 'accountCode', label: 'Số TK', align: 'center', widthClass: 'w-20', mono: true },
          { key: 'accountNature', label: 'Tính chất', align: 'center', widthClass: 'w-24', badge: true },
          { key: 'taxName', label: 'Tên sắc thuế / Phí', align: 'left', minWidthClass: 'min-w-[200px]', secondaryKey: 'englishName' },
          { key: 'treasuryItemCode', label: 'Tiểu mục NSNN', align: 'center', widthClass: 'w-28', mono: true, tone: 'sky', combineKey: 'chapterCode' },
          { key: 'defaultRate', label: 'Thuế suất', align: 'center', widthClass: 'w-24', mono: true, tone: 'rose' },
          { key: 'legalBasis', label: 'Căn cứ pháp lý', align: 'left', minWidthClass: 'min-w-[180px]' },
          { key: 'status', label: 'Trạng thái', align: 'center', widthClass: 'w-24', statusBadge: true }
        ]
      },
      chart_of_accounts: {
        tabLabel: 'Hệ Thống Tài Khoản',
        searchPlaceholder: 'Tìm số TK (111, 1331, 33311...), tên tiếng Việt/Anh...',
        natureFilterOptions: [
          { value: 'ALL', label: 'Tất cả tính chất' },
          { value: 'Dư Nợ', label: 'Dư Nợ' },
          { value: 'Dư Có', label: 'Dư Có' },
          { value: 'Lưỡng tính', label: 'Lưỡng tính' }
        ],
        columns: [
          { key: 'stt', label: 'STT', align: 'center', widthClass: 'w-12', mono: true },
          { key: 'accountCode', label: 'Số tài khoản', align: 'left', widthClass: 'w-24', mono: true },
          { key: 'accountName', label: 'Tên tài khoản', align: 'left', minWidthClass: 'min-w-[200px]' },
          { key: 'accountNature', label: 'Tính chất', align: 'center', widthClass: 'w-28', badge: true },
          { key: 'englishName', label: 'Tên tiếng Anh', align: 'left', minWidthClass: 'min-w-[200px]' },
          { key: 'description', label: 'Diễn giải', align: 'left', widthClass: 'w-32' },
          { key: 'status', label: 'Trạng thái', align: 'center', widthClass: 'w-28', statusBadge: true }
        ]
      },
      income_tax_brackets: {
        tabLabel: 'Biểu Thuế Thu Nhập',
        title: 'Biểu Thuế Thu Nhập Cá Nhân Lũy Tiến (VND)',
        currencyCode: 'VND',
        amountStep: '100000',
        monthlyHeader: 'Biểu tính thuế theo tháng (VND)',
        yearlyHeader: 'Biểu tính thuế theo năm (VND)',
        bracketLabel: 'Bậc',
        rateLabel: 'Thuế suất (%)'
      },
      tax_returns: {
        returnType: 'VN_VAT_01',
        title: 'Tờ khai thuế GTGT Mẫu 01/GTGT (TT 80/2021)',
        boxes: [
          { code: '21', label: 'Không phát sinh hoạt động mua, bán trong kỳ', group: 'META', type: 'flag' },
          { code: '23', label: 'Giá trị hàng hóa, dịch vụ mua vào', group: 'PURCHASE', type: 'gross' },
          { code: '24', label: 'Thuế GTGT hàng hóa, dịch vụ mua vào', group: 'PURCHASE', type: 'tax' },
          { code: '25', label: 'Tổng số thuế GTGT được khấu trừ kỳ này', group: 'SUMMARY', type: 'tax' },
          { code: '26', label: 'Hàng hóa, dịch vụ bán ra không chịu thuế GTGT', group: 'SALE', type: 'gross' },
          { code: '29', label: 'Hàng hóa, dịch vụ bán ra thuế suất 0%', group: 'SALE', type: 'gross' },
          { code: '30', label: 'Hàng hóa, dịch vụ bán ra thuế suất 5%', group: 'SALE', type: 'gross' },
          { code: '31', label: 'Thuế GTGT bán ra 5%', group: 'SALE', type: 'tax' },
          { code: '32', label: 'Hàng hóa, dịch vụ bán ra thuế suất 8% / 10%', group: 'SALE', type: 'gross' },
          { code: '33', label: 'Thuế GTGT bán ra 8% / 10%', group: 'SALE', type: 'tax' },
          { code: '40', label: 'Thuế GTGT phải nộp trong kỳ', group: 'NET', type: 'net' },
          { code: '43', label: 'Thuế GTGT còn được khấu trừ chuyển kỳ sau', group: 'NET', type: 'net' }
        ]
      }
    },
    statutoryDefaults: {
      taxCodes: [
        { code: 'VAT-KCT', name: 'Không chịu thuế GTGT (KCT)', taxType: 'EXEMPT', taxGroup: 'VAT_RATE', rate: 0, isRecoverable: false, peppolTaxCategory: 'E', glAccountCode: '33311', subItemCode: '1701', saleGrossBox: '26', saleTaxBox: null, purchaseGrossBox: '23', purchaseTaxBox: null },
        { code: 'VAT-0', name: 'Thuế GTGT 0% (Xuất khẩu)', taxType: 'EXEMPT', taxGroup: 'VAT_RATE', rate: 0, isRecoverable: true, peppolTaxCategory: 'Z', glAccountCode: '33311', subItemCode: '1701', saleGrossBox: '29', saleTaxBox: null, purchaseGrossBox: '23', purchaseTaxBox: null },
        { code: 'VAT-5', name: 'Thuế GTGT 5%', taxType: 'OUTPUT_TAX', taxGroup: 'VAT_RATE', rate: 0.05, isRecoverable: true, peppolTaxCategory: 'S', glAccountCode: '33311', subItemCode: '1701', saleGrossBox: '30', saleTaxBox: '31', purchaseGrossBox: '23', purchaseTaxBox: '24' },
        { code: 'VAT-8', name: 'Thuế GTGT 8% (Ưu đãi)', taxType: 'OUTPUT_TAX', taxGroup: 'VAT_RATE', rate: 0.08, isRecoverable: true, peppolTaxCategory: 'S', glAccountCode: '33311', subItemCode: '1701', saleGrossBox: '32', saleTaxBox: '33', purchaseGrossBox: '23', purchaseTaxBox: '24' },
        { code: 'VAT-10', name: 'Thuế GTGT 10% (Phổ thông)', taxType: 'OUTPUT_TAX', taxGroup: 'VAT_RATE', rate: 0.10, isRecoverable: true, peppolTaxCategory: 'S', glAccountCode: '33311', subItemCode: '1701', saleGrossBox: '32', saleTaxBox: '33', purchaseGrossBox: '23', purchaseTaxBox: '24' }
      ]
    }
  },

  AU: {
    countryCode: 'AU',
    name: 'Australia (AU) — ATO / AASB / GST / Peppol PINT A-NZ / BAS / STP2',
    shortName: 'Australia (AU)',
    status: 'READY',
    badgeLabel: 'AU • ATO & Peppol Ready',
    policyTitle: 'Đang áp dụng chuẩn pháp luật Australia (AU — ATO / AASB / Peppol PINT A-NZ)',
    policyDescription: 'Tự động áp dụng Hệ thống tài khoản 52+ TK AASB, Bảng thuế GST 10% / CAP / FRE / EXP / INP / N-T, Biểu thuế TNCN ATO 5 bậc, BAS (G1, 1A, 1B, W1, W2, W3), No-ABN 47%, Peppol PINT A-NZ & Payday Super 12%.',
    applyPresetLabel: 'Áp dụng chuẩn Australia (ATO)',
    taxEngine: 'AU_ATO_GST_WITHHOLDING',
    einvoiceStandard: 'PEPPOL_PINT_A_NZ_1_1',
    defaults: {
      functionalCurrency: 'AUD',
      reportingCurrency: 'AUD',
      fxSource: 'FRANKFURTER',
      dateFormat: 'YYYY-MM-DD',
      fiscalYearStartMonth: 7,
      fiscalYearLabel: '1 Jul – 30 Jun',
      defaultTimeZone: 'Australia/Sydney',
      accountingStandard: 'AASB',
      defaultTaxRate: '10',
      einvoiceStandard: 'PEPPOL_PINT_A_NZ_1_1',
      einvoiceProvider: 'storecove',
      certProvider: 'PEPPOL-AP',
      returnType: 'AU_BAS',
      returnMethod: 'SIMPLER',
      cashDenominations: [100, 50, 20, 10, 5, 2, 1, 0.5, 0.2, 0.1, 0.05],
      accountRoles: {
        cash: '1110',
        cashDetail: '1110',
        bank: '1120',
        bankDetail: '1120',
        receivable: '1200',
        payable: '2000',
        revenue: '4100',
        cogs: '5100',
        opex: '6200',
        advance: '1250',
        otherIncome: '4200',
        equity: '3100',
        standardBadge: 'Live DB • AASB / ATO',
        cashBookFormBadge: 'AU Cash Book (AASB)'
      }
    },
    onboardingSchema: {
      selectLabel: 'Australia (AU) — Chuẩn ATO, AASB/IFRS, GST 10%, BAS, Peppol PINT A-NZ & STP2/Payday Super',
      taxIdField: {
        label: 'ABN (Australian Business Number — 11 chữ số)',
        placeholder: '51824753556',
        lookupLabel: 'Kiểm tra ABN (ATO)',
        lookupSupported: true,
        required: false,
        pattern: '^\\d{11}$',
        errorMessage: 'ABN của Úc phải gồm đúng 11 chữ số vượt qua thuật toán checksum của ATO.'
      },
      placeholders: {
        companyName: 'Southern Cross Retail Pty Ltd',
        email: 'finance@company.com.au',
        address: 'Level 10, 1 Martin Place, Sydney NSW 2000, Australia',
        phone: '+61280001234',
        legalRep: 'Director Full Name',
        storeName: 'Sydney CBD Flagship',
        deptCode: 'SYD01',
        warehouseCode: 'WH-SYD01',
        siteCode: 'SITE-SYD01'
      },
      summaryHtml: '<strong>Chuẩn Australia (AU — ATO Ready):</strong> Tự động khởi tạo luồng dữ liệu riêng chuẩn Úc: Năm tài chính <strong>1 Jul – 30 Jun</strong>, Hệ thống tài khoản <strong>52+ TK AASB</strong>, Bảng thuế <strong>GST 10% / CAP / FRE / EXP / INP / N-T</strong>, Ánh xạ tờ khai <strong>BAS (G1, 1A, 1B, W1, W2, W3)</strong>, <strong>No-ABN Withholding 47%</strong>, Hóa đơn điện tử <strong>Peppol PINT A-NZ 1.1</strong>, <strong>STP Phase 2 &amp; Payday Super 12%</strong>, và <strong>Audit Trail SHA-256</strong> lưu trữ 7 năm.',
      accountingStandardOptions: [
        { value: 'AASB', label: 'Australian Accounting Standards (AASB / IFRS)' },
        { value: 'AASB_SDS', label: 'AASB Simplified Disclosures (Tier 2)' },
        { value: 'IFRS', label: 'IFRS Full Standard' }
      ],
      taxRateLabel: 'Thuế suất GST mặc định (AU)',
      taxRateOptions: [
        { value: '10', label: '10% (Standard GST)' },
        { value: '0', label: '0% (GST-Free / Not Registered)' }
      ],
      einvoiceProviderLabel: 'Peppol Access Point (PINT A-NZ)',
      einvoiceProviderOptions: [
        { value: 'storecove', label: 'Storecove (Peppol PINT A-NZ Access Point)' },
        { value: 'link4', label: 'Link4 (Peppol Australia Access Point)' },
        { value: 'messagexchange', label: 'MessageXchange (Peppol A-NZ Access Point)' },
        { value: 'NONE', label: 'Chưa kết nối / Cấu hình sau' }
      ],
      statutoryPanelTitle: 'Cấu hình Thuế & Pháp lý Australia (ATO / GST / BAS / Peppol PINT A-NZ)',
      statutoryPanelBadge: 'Năm tài chính 1 Jul – 30 Jun',
      statutoryPanelHint: 'Tự động khởi tạo 6 mã thuế ATO (GST, CAP, FRE, EXP, INP, N-T), ánh xạ BAS, kiểm tra ngưỡng $1,000 AUD (GSTR 2013/1), khấu trừ 47% No-ABN, STP Phase 2 & Payday Super 12% SG.',
      statutoryFields: [
        {
          key: 'acn',
          label: 'ACN (Australian Company Number — 9 số)',
          type: 'text',
          defaultValue: '',
          placeholder: 'Ví dụ: 000000019 (tùy chọn)',
          maxLength: 11,
          mono: true
        },
        {
          key: 'isGstRegistered',
          label: 'Đăng ký thuế GST (Ngưỡng $75,000 AUD)',
          type: 'select',
          defaultValue: 'true',
          options: [
            { value: 'true', label: 'Đã đăng ký GST (10% — Xuất Tax Invoice & RCTI)' },
            { value: 'false', label: 'Chưa đăng ký GST (Xuất Regular Invoice 0%)' }
          ]
        },
        {
          key: 'accountingBasis',
          label: 'Phương pháp hạch toán BAS',
          type: 'select',
          defaultValue: 'ACCRUAL',
          options: [
            { value: 'ACCRUAL', label: 'Accrual (Theo ngày phát hành hóa đơn)' },
            { value: 'CASH', label: 'Cash (Theo ngày thực thu / thực chi)' }
          ]
        },
        {
          key: 'reportingFrequency',
          label: 'Tần suất kê khai BAS',
          type: 'select',
          defaultValue: 'QUARTERLY',
          options: [
            { value: 'QUARTERLY', label: 'Quarterly (Hàng quý — Mặc định ATO)' },
            { value: 'MONTHLY', label: 'Monthly (Hàng tháng)' },
            { value: 'ANNUALLY', label: 'Annually (Hàng năm)' }
          ]
        },
        {
          key: 'basMethod',
          label: 'Mẫu tờ khai BAS',
          type: 'select',
          defaultValue: 'SIMPLER',
          options: [
            { value: 'SIMPLER', label: 'Simpler BAS (G1, 1A, 1B, W1, W2, W3)' },
            { value: 'FULL', label: 'Full BAS (Bao gồm G2, G3, G10, G11)' }
          ]
        },
        {
          key: 'peppolParticipantId',
          label: 'Peppol Participant ID (PINT A-NZ)',
          type: 'text',
          defaultValue: '',
          placeholder: 'Tự sinh: 0151:<ABN 11 số>',
          mono: true
        }
      ]
    },
    settingsSchema: {
      accountingTabTitle: 'Tham số kế toán chuẩn Australia (AASB / ATO)',
      showTt99ConversionBanner: false,
      vatRateLabel: 'Thuế suất GST mặc định (%)',
      exciseSubtabLabel: 'Excise / Luxury Tax',
      einvoiceFormLabel: 'Peppol Spec / Profile',
      einvoiceSeriesLabel: 'Peppol Participant ID (0151:ABN)',
      fxSourceOptions: [
        { value: '', label: '-- Chưa cấu hình --' },
        { value: 'FRANKFURTER', label: 'Frankfurter / ECB Reference Rates (AUD)' },
        { value: 'VIETCOMBANK', label: 'Vietcombank (Tham khảo VND)' }
      ],
      certProviderOptions: [
        { value: '', label: '-- Để trống --' },
        { value: 'PEPPOL-AP', label: 'Peppol PINT A-NZ Access Point TLS / AS4' },
        { value: 'ATO-RAM', label: 'ATO RAM / Digital Identity' }
      ]
    },
    tableSchemas: {
      tax_schedule: {
        tabLabel: 'Bảng Mã Thuế ATO & BAS',
        searchPlaceholder: 'Tìm mã GST/CAP/FRE/EXP/INP, TK AASB (2110, 2120...), chỉ tiêu BAS...',
        groupFilterOptions: [
          { value: 'ALL', label: 'Tất cả mã thuế ATO' },
          { value: 'GST_OUTPUT', label: 'GST Output (BAS 1A)' },
          { value: 'GST_CAPITAL', label: 'Capital Acquisitions GST (BAS G10 / 1B)' },
          { value: 'GST_FREE', label: 'GST-Free Supplies (BAS G3)' },
          { value: 'GST_EXPORT', label: 'GST-Free Exports (BAS G2)' },
          { value: 'GST_INPUT_TAXED', label: 'Input Taxed / Non-recoverable (BAS G11)' },
          { value: 'PAYROLL_TAX', label: 'PAYG Withholding (BAS W2 / STP2)' },
          { value: 'WITHHOLDING_TAX', label: 'No-ABN Withholding 47% (BAS W3)' },
          { value: 'SUPERANNUATION', label: 'Payday Super 12% SG' },
          { value: 'OUT_OF_SCOPE', label: 'Out of Scope (N-T)' }
        ],
        formFields: {
          codePlaceholder: 'GST-FREE',
          namePlaceholder: 'GST on Sales (10%)',
          accountPlaceholder: '2110',
          ratePlaceholder: '10%',
          subItemLabel: 'Chỉ tiêu BAS / Peppol',
          subItemPlaceholder: 'BAS-1A',
          authorityLabel: 'Cơ quan thuế (ATO)',
          legalBasisPlaceholder: 'GST Act 1999 / TAA 1953'
        },
        columns: [
          { key: 'stt', label: 'STT', align: 'center', widthClass: 'w-10', mono: true },
          { key: 'taxCode', label: 'Mã GST', align: 'left', widthClass: 'w-24', mono: true, tone: 'emerald' },
          { key: 'accountCode', label: 'TK AASB', align: 'center', widthClass: 'w-20', mono: true },
          { key: 'accountNature', label: 'Tính chất', align: 'center', widthClass: 'w-24', badge: true },
          { key: 'taxName', label: 'Mô tả sắc thuế ATO', align: 'left', minWidthClass: 'min-w-[200px]', secondaryKey: 'englishName' },
          { key: 'treasuryItemCode', label: 'Chỉ tiêu BAS / Peppol', align: 'center', widthClass: 'w-28', mono: true, tone: 'sky', combineKey: 'chapterCode' },
          { key: 'defaultRate', label: 'Thuế suất', align: 'center', widthClass: 'w-24', mono: true, tone: 'rose' },
          { key: 'legalBasis', label: 'Căn cứ ATO / Đạo luật', align: 'left', minWidthClass: 'min-w-[180px]' },
          { key: 'status', label: 'Trạng thái', align: 'center', widthClass: 'w-24', statusBadge: true }
        ]
      },
      chart_of_accounts: {
        tabLabel: 'Hệ Thống Tài Khoản (AASB)',
        searchPlaceholder: 'Tìm số TK AASB (1110, 2110, 4100...), tên tiếng Anh/Việt...',
        natureFilterOptions: [
          { value: 'ALL', label: 'Tất cả tính chất' },
          { value: 'Dư Nợ', label: 'Dư Nợ (Debit)' },
          { value: 'Dư Có', label: 'Dư Có (Credit)' },
          { value: 'Lưỡng tính', label: 'Lưỡng tính (Both)' }
        ],
        columns: [
          { key: 'stt', label: 'STT', align: 'center', widthClass: 'w-12', mono: true },
          { key: 'accountCode', label: 'TK AASB', align: 'left', widthClass: 'w-24', mono: true },
          { key: 'accountName', label: 'Tên tài khoản', align: 'left', minWidthClass: 'min-w-[200px]' },
          { key: 'accountNature', label: 'Tính chất', align: 'center', widthClass: 'w-28', badge: true },
          { key: 'englishName', label: 'AASB Account Name', align: 'left', minWidthClass: 'min-w-[200px]' },
          { key: 'description', label: 'Phân loại / BAS Mapping', align: 'left', widthClass: 'w-32' },
          { key: 'status', label: 'Trạng thái', align: 'center', widthClass: 'w-28', statusBadge: true }
        ]
      },
      income_tax_brackets: {
        tabLabel: 'Biểu Thuế TNCN (ATO)',
        title: 'Biểu Thuế Thu Nhập Cá Nhân Resident (ATO Stage 3 — AUD)',
        currencyCode: 'AUD',
        amountStep: '100',
        monthlyHeader: 'Ngưỡng thu nhập tháng (AUD)',
        yearlyHeader: 'Ngưỡng thu nhập năm (AUD)',
        bracketLabel: 'Bậc',
        rateLabel: 'Marginal Rate (%)'
      },
      tax_returns: {
        returnType: 'AU_BAS',
        title: 'ATO Business Activity Statement (BAS)',
        boxes: [
          { code: 'G1', label: 'Total sales (incl. GST)', group: 'SALE', type: 'gross' },
          { code: 'G2', label: 'Export sales', group: 'SALE', type: 'gross' },
          { code: 'G3', label: 'Other GST-free sales', group: 'SALE', type: 'gross' },
          { code: 'G10', label: 'Capital purchases', group: 'PURCHASE', type: 'gross' },
          { code: 'G11', label: 'Non-capital purchases', group: 'PURCHASE', type: 'gross' },
          { code: '1A', label: 'GST on sales', group: 'SALE', type: 'tax' },
          { code: '1B', label: 'GST on purchases', group: 'PURCHASE', type: 'tax' },
          { code: 'W1', label: 'Total salary, wages and other payments', group: 'PAYROLL', type: 'gross' },
          { code: 'W2', label: 'Amount withheld from salaries, wages', group: 'PAYROLL', type: 'tax' },
          { code: 'W3', label: 'Other amounts withheld (No-ABN 47%)', group: 'WITHHOLDING', type: 'tax' }
        ]
      }
    },
    statutoryDefaults: {
      taxCodes: AU_TAX_CODE_DEFAULTS.map(def => ({
        code: def.code,
        name: def.name,
        taxType: def.taxType,
        taxGroup: def.taxType,
        rate: def.rate,
        isRecoverable: def.isRecoverable,
        peppolTaxCategory: def.peppolTaxCategory,
        glAccountCode: def.code === 'CAP' ? '2120' : (def.code === 'INP' ? '6190' : '2110'),
        subItemCode: def.saleTaxBox || def.purchaseTaxBox || def.saleGrossBox || def.purchaseGrossBox || '',
        saleGrossBox: def.saleGrossBox,
        saleTaxBox: def.saleTaxBox,
        purchaseGrossBox: def.purchaseGrossBox,
        purchaseTaxBox: def.purchaseTaxBox
      }))
    }
  },
  US: {
    countryCode: 'US',
    name: 'United States (US) — US GAAP, Wayfair Sales/SaaS Tax, § 3406, DBNA UBL 2.3 & Form 941',
    shortName: 'United States (US)',
    status: 'READY',
    badgeLabel: 'US • IRS / US GAAP',
    policyTitle: 'Đang áp dụng chuẩn pháp luật Hoa Kỳ (US — IRS / US GAAP / Sales & SaaS Tax)',
    policyDescription: 'Hỗ trợ Sales & Use Tax đa bang theo Wayfair Economic Nexus, SaaS Taxability (NY 100%, TX 80%, CA miễn thuế), Chứng từ miễn thuế (Resale/SST), Khấu trừ 24% § 3406, ASC 606, DBNA UBL 2.3, Form 941 và POS Anti-Zapper / FACTA.',
    applyPresetLabel: 'Áp dụng chuẩn Hoa Kỳ (US)',
    taxEngine: 'USA_GAAP_SALES_TAX_DBNA',
    einvoiceStandard: 'DBNA-UBL-2.3',
    defaults: {
      functionalCurrency: 'USD',
      reportingCurrency: 'USD',
      fxSource: 'FRANKFURTER',
      dateFormat: 'MM/DD/YYYY',
      fiscalYearStartMonth: 1,
      fiscalYearLabel: '1 Jan – 31 Dec (IRS Calendar Year)',
      defaultTimeZone: 'America/New_York',
      accountingStandard: 'US_GAAP',
      defaultTaxRate: '8.875',
      einvoiceStandard: 'DBNA-UBL-2.3',
      einvoiceProvider: 'dbna',
      certProvider: 'IRS-TCC',
      returnType: 'US_SALES_USE_TAX_RETURN',
      returnMethod: 'DESTINATION',
      cashDenominations: [100, 50, 20, 10, 5, 2, 1, 0.25, 0.1, 0.05, 0.01],
      accountRoles: {
        cash: '1010',
        cashDetail: '1010',
        bank: '1020',
        bankDetail: '1020',
        receivable: '1200',
        payable: '2000',
        revenue: '4000',
        cogs: '5000',
        opex: '6100',
        advance: '1300',
        otherIncome: '4200',
        equity: '3100',
        standardBadge: 'CSDL Thực • US GAAP',
        cashBookFormBadge: 'US Cash & Treasury Ledger'
      }
    },
    onboardingSchema: {
      selectLabel: 'United States (US) — US GAAP, Sales/SaaS Tax, § 3406, DBNA & FACTA POS',
      taxIdField: {
        label: 'Employer Identification Number (EIN — IRS 9 digits)',
        placeholder: 'Ví dụ: 12-3456789',
        lookupLabel: 'Kiểm tra EIN',
        lookupSupported: true,
        required: false,
        pattern: '^\\d{2}-?\\d{7}$',
        errorMessage: 'EIN Hoa Kỳ phải gồm đúng 9 chữ số hợp lệ theo chuẩn IRS (XX-XXXXXXX).'
      },
      placeholders: {
        companyName: 'Example Corporation Inc.',
        email: 'tax@us-company.com',
        address: '350 Fifth Avenue, New York, NY 10118',
        phone: '+1 212 555 0100',
        legalRep: 'Chief Financial Officer',
        storeName: 'NYC Flagship Store',
        deptCode: 'NYC01',
        warehouseCode: 'WH-NYC',
        siteCode: 'SITE-US'
      },
      summaryHtml: '<strong>Chuẩn Hoa Kỳ (US — IRS / US GAAP):</strong> Tự động cấu hình đồng tiền <strong>USD</strong>, hệ thống tài khoản US GAAP (1010–8200), Wayfair Sales &amp; Use Tax đa bang, ma trận thuế SaaS/POS, chứng chỉ miễn thuế Resale, khấu trừ 24% § 3406 (W-9/1099-NEC), ASC 606 và DBNA UBL 2.3.',
      accountingStandardOptions: [
        { value: 'US_GAAP', label: 'US GAAP (ASC 606 / Financial Accounting)' },
        { value: 'US_CASH_TAX', label: 'IRS Cash Tax Basis (Small Business)' }
      ],
      taxRateLabel: 'Thuế suất Sales Tax mặc định (%)',
      taxRateOptions: [
        { value: '8.875', label: '8.875% (New York City Combined)' },
        { value: '8.25', label: '8.25% (Texas / Illinois Combined)' },
        { value: '7.25', label: '7.25% (California State Base)' },
        { value: '6.5', label: '6.5% (Washington State)' },
        { value: '0', label: '0% (DE / OR / MT / NH — No State Sales Tax)' }
      ],
      einvoiceProviderLabel: 'US B2B E-Invoice / Tax Engine',
      einvoiceProviderOptions: [
        { value: 'dbna', label: 'DBNA UBL 2.3 Exchange Network' },
        { value: 'avalara_avatax', label: 'US Tax Compliance API (Tax Engine)' },
        { value: 'NONE', label: 'Chưa kết nối / Cấu hình sau' }
      ],
      statutoryPanelTitle: 'Cấu hình Thuế & Tuân thủ Hoa Kỳ (Sales/SaaS Tax, § 3406 & POS)',
      statutoryPanelBadge: 'IRS Tax Year 1 Jan – 31 Dec',
      statutoryPanelHint: 'Quản lý bang trụ sở, phương pháp Sourcing (Destination/Origin), đăng ký Wayfair Nexus, tuân thủ hóa đơn DBNA và chống gian lận POS FACTA.',
      statutoryFields: [
        {
          key: 'defaultStateCode',
          label: 'Bang trụ sở / Nexus chính (State)',
          type: 'select',
          defaultValue: 'NY',
          options: [
            { value: 'NY', label: 'New York (NY — SaaS 100% taxable, 8.875%)' },
            { value: 'TX', label: 'Texas (TX — SaaS 80% taxable base, 8.25%)' },
            { value: 'CA', label: 'California (CA — Cloud SaaS exempt, 8.75% goods)' },
            { value: 'WA', label: 'Washington (WA — SaaS 100% taxable, 10.25%)' },
            { value: 'DE', label: 'Delaware (DE — 0% Sales Tax)' }
          ]
        },
        {
          key: 'sourcingRule',
          label: 'Quy tắc tính thuế bang (Sales Tax Sourcing)',
          type: 'select',
          defaultValue: 'DESTINATION',
          options: [
            { value: 'DESTINATION', label: 'Destination Sourcing (Theo địa chỉ giao hàng/khách hàng)' },
            { value: 'ORIGIN', label: 'Origin Sourcing (Theo kho/cửa hàng xuất bán nội bang)' }
          ]
        },
        {
          key: 'accountingBasis',
          label: 'Phương pháp kế toán (Accounting Basis)',
          type: 'select',
          defaultValue: 'ACCRUAL',
          options: [
            { value: 'ACCRUAL', label: 'Accrual (US GAAP / ASC 606)' },
            { value: 'CASH', label: 'Cash Basis' }
          ]
        },
        {
          key: 'posFactaEnabled',
          label: 'POS Anti-Zapper & FACTA Masking',
          type: 'checkbox',
          defaultValue: true,
          checkboxLabel: 'Bật chuỗi băm chống xóa bill (Anti-Zapper) & che số thẻ <= 4 số cuối (FACTA)'
        }
      ]
    },
    settingsSchema: {
      accountingTabTitle: 'US GAAP, Sales/Use Tax, § 3406 & ASC 606 Settings',
      showTt99ConversionBanner: false,
      vatRateLabel: 'Combined Sales Tax Rate (%)',
      exciseSubtabLabel: 'Federal & State Excise',
      einvoiceFormLabel: 'Tax Form (W-9 / 1099 / DBNA)',
      einvoiceSeriesLabel: 'DBNA Endpoint / Seller Permit',
      fxSourceOptions: [
        { value: 'FRANKFURTER', label: 'Frankfurter / Federal Reference FX' }
      ],
      certProviderOptions: [
        { value: '', label: '-- Để trống --' },
        { value: 'IRS-TCC', label: 'IRS FIRE / IRIS Transmitter Control Code' },
        { value: 'DBNA-PKI', label: 'DBNA Access Point Certificate' }
      ]
    },
    tableSchemas: {
      tax_schedule: {
        tabLabel: 'US Sales, Use, SaaS & 1099 Tax Schedule',
        searchPlaceholder: 'Search US tax code (US_STAX, US_SAAS, US_USE_TAX, US_WHT24)...',
        groupFilterOptions: [
          { value: 'ALL', label: 'All US Tax Categories' },
          { value: 'OUTPUT_TAX', label: 'Sales Tax & SaaS Output' },
          { value: 'INPUT_TAX', label: 'Consumer Use Tax' },
          { value: 'EXEMPT', label: 'Resale / Exempt Certificate' },
          { value: 'WITHHOLDING_TAX', label: 'IRS § 3406 Backup Withholding (24%)' }
        ],
        formFields: {
          codePlaceholder: 'US_STAX',
          namePlaceholder: 'State & Local Sales Tax',
          accountPlaceholder: '2110',
          ratePlaceholder: '8.875%',
          subItemLabel: 'Return Box',
          subItemPlaceholder: 'S1_STATE_TAX_COLLECTED',
          authorityLabel: 'Authority (State / IRS)',
          legalBasisPlaceholder: 'South Dakota v. Wayfair / IRC § 3406'
        },
        columns: [
          { key: 'stt', label: 'STT', align: 'center', widthClass: 'w-10', mono: true },
          { key: 'taxCode', label: 'Tax Code', align: 'left', widthClass: 'w-24', mono: true, tone: 'emerald' },
          { key: 'accountCode', label: 'GL Acct', align: 'center', widthClass: 'w-20', mono: true },
          { key: 'accountNature', label: 'Side', align: 'center', widthClass: 'w-24', badge: true },
          { key: 'taxName', label: 'US Tax / Compliance Rule', align: 'left', minWidthClass: 'min-w-[200px]', secondaryKey: 'englishName' },
          { key: 'treasuryItemCode', label: 'Return Box', align: 'center', widthClass: 'w-28', mono: true, tone: 'sky', combineKey: 'chapterCode' },
          { key: 'defaultRate', label: 'Rate', align: 'center', widthClass: 'w-24', mono: true, tone: 'rose' },
          { key: 'legalBasis', label: 'Statute / IRC Basis', align: 'left', minWidthClass: 'min-w-[180px]' },
          { key: 'status', label: 'Status', align: 'center', widthClass: 'w-24', statusBadge: true }
        ]
      },
      chart_of_accounts: {
        tabLabel: 'Chart of Accounts (US GAAP)',
        searchPlaceholder: 'Search US GAAP account (1010, 2110, 2400 Deferred Rev, 4100)...',
        natureFilterOptions: [
          { value: 'ALL', label: 'All Normal Sides' },
          { value: 'Dư Nợ', label: 'Debit' },
          { value: 'Dư Có', label: 'Credit' },
          { value: 'Lưỡng tính', label: 'Both' }
        ],
        columns: [
          { key: 'stt', label: 'STT', align: 'center', widthClass: 'w-12', mono: true },
          { key: 'accountCode', label: 'US GAAP', align: 'left', widthClass: 'w-24', mono: true },
          { key: 'accountName', label: 'Account Title', align: 'left', minWidthClass: 'min-w-[200px]' },
          { key: 'accountNature', label: 'Normal Side', align: 'center', widthClass: 'w-28', badge: true },
          { key: 'englishName', label: 'ASC Category', align: 'left', minWidthClass: 'min-w-[200px]' },
          { key: 'description', label: 'Tax / ASC Mapping', align: 'left', widthClass: 'w-32' },
          { key: 'status', label: 'Status', align: 'center', widthClass: 'w-28', statusBadge: true }
        ]
      },
      income_tax_brackets: {
        tabLabel: 'Federal Income Tax Brackets (IRS)',
        title: 'IRS Federal Income Tax Brackets (Single Resident — USD)',
        currencyCode: 'USD',
        amountStep: '500',
        monthlyHeader: 'Monthly Taxable Bracket (USD)',
        yearlyHeader: 'Annual Taxable Bracket (USD)',
        bracketLabel: 'Bracket',
        rateLabel: 'Marginal Rate (%)'
      },
      tax_returns: {
        returnType: 'US_SALES_USE_TAX_RETURN',
        title: 'US State Sales, Use Tax & Form 941 Summary',
        boxes: [
          { code: 'G1_GROSS_SALES', label: 'Total Gross Sales', group: 'SALE', type: 'gross' },
          { code: 'E1_EXEMPT_RESALE', label: 'Exempt Resale & Non-Taxable SaaS', group: 'SALE', type: 'gross' },
          { code: 'T1_TAXABLE_SALES', label: 'Net Taxable Sales', group: 'SALE', type: 'gross' },
          { code: 'S1_STATE_TAX_COLLECTED', label: 'State Sales Tax Collected', group: 'SALE', type: 'tax' },
          { code: 'L1_LOCAL_TAX_COLLECTED', label: 'Local / County Sales Tax Collected', group: 'SALE', type: 'tax' },
          { code: 'U1_USE_TAX_SELF_ASSESSED', label: 'Consumer Use Tax Accrued (AP)', group: 'PURCHASE', type: 'tax' },
          { code: 'W1_PAYROLL_GROSS', label: 'Form 941 Gross Wages', group: 'PAYROLL', type: 'gross' },
          { code: 'W2_FICA_MED_FIT', label: 'FIT + Social Security + Medicare Withheld', group: 'PAYROLL', type: 'tax' },
          { code: 'W3_BACKUP_WITHHOLDING_24', label: 'IRS § 3406 Backup Withholding (24%)', group: 'WITHHOLDING', type: 'tax' }
        ]
      }
    },
    statutoryDefaults: {
      taxCodes: [
        { code: 'US_STAX', name: 'State & Local Sales Tax', taxType: 'OUTPUT_TAX', taxGroup: 'OUTPUT_TAX', rate: 0.08875, isRecoverable: false, peppolTaxCategory: 'S', glAccountCode: '2110', subItemCode: 'S1_STATE_TAX_COLLECTED', saleGrossBox: 'G1_GROSS_SALES', saleTaxBox: 'S1_STATE_TAX_COLLECTED', purchaseGrossBox: null, purchaseTaxBox: null },
        { code: 'US_SAAS', name: 'SaaS & Cloud Subscription Tax', taxType: 'OUTPUT_TAX', taxGroup: 'OUTPUT_TAX', rate: 0.08875, isRecoverable: false, peppolTaxCategory: 'S', glAccountCode: '2110', subItemCode: 'T2_SAAS_TAXABLE', saleGrossBox: 'T2_SAAS_TAXABLE', saleTaxBox: 'S1_STATE_TAX_COLLECTED', purchaseGrossBox: null, purchaseTaxBox: null },
        { code: 'US_RESALE', name: 'Exempt Resale / SST Certificate', taxType: 'EXEMPT', taxGroup: 'EXEMPT', rate: 0, isRecoverable: true, peppolTaxCategory: 'E', glAccountCode: '2110', subItemCode: 'E1_EXEMPT_RESALE', saleGrossBox: 'E1_EXEMPT_RESALE', saleTaxBox: null, purchaseGrossBox: null, purchaseTaxBox: null },
        { code: 'US_USE_TAX', name: 'AP Consumer Use Tax Self-Assessment', taxType: 'INPUT_TAX', taxGroup: 'INPUT_TAX', rate: 0.08875, isRecoverable: false, peppolTaxCategory: 'O', glAccountCode: '2120', subItemCode: 'U1_USE_TAX_SELF_ASSESSED', saleGrossBox: null, saleTaxBox: null, purchaseGrossBox: 'U1_USE_TAX_SELF_ASSESSED', purchaseTaxBox: 'U1_USE_TAX_SELF_ASSESSED' },
        { code: 'US_NT', name: 'Out-of-Scope / Exempt Interstate', taxType: 'OUT_OF_SCOPE', taxGroup: 'EXEMPT', rate: 0, isRecoverable: true, peppolTaxCategory: 'O', glAccountCode: '4000', subItemCode: 'E1_EXEMPT_RESALE', saleGrossBox: 'E1_EXEMPT_RESALE', saleTaxBox: null, purchaseGrossBox: null, purchaseTaxBox: null }
      ]
    }
  }
};

function buildEuMemberCountrySchema(code) {
  const m = EU_MEMBER_VAT_MATRIX[code] || EU_MEMBER_VAT_MATRIX.EU;
  const stdPct = String(Number((m.standardRate * 100).toFixed(2)));
  const redPct = String(Number((m.reducedRate * 100).toFixed(2)));
  const vatPrefix = code === 'EU' ? 'DE' : code;
  return {
    countryCode: code,
    name: `${m.name} (${code}) — EU VAT Directive, ViDA, Union OSS, EN 16931 & ${m.posRegime}`,
    shortName: `${m.name} (${code})`,
    status: 'READY',
    badgeLabel: `${code} • EU VAT / EN 16931`,
    policyTitle: `Đang áp dụng chuẩn pháp luật EU / ${m.name} (${code})`,
    policyDescription: `Áp dụng EU VAT Directive 2006/112/EC & ViDA: Thuế chuẩn ${stdPct}% / Giảm ${redPct}%, Reverse Charge B2B nội khối (Art. 196 / ESL), Union OSS B2C (ngưỡng €10.000), Giới hạn hóa đơn đơn giản €${m.simplifiedThresholdEur}, HĐĐT ${m.einvoiceStandard} (EN 16931) và POS ${m.posRegime}.`,
    applyPresetLabel: `Áp dụng chuẩn ${m.name} (${code})`,
    taxEngine: 'EU_VAT_VIDA_EN16931',
    einvoiceStandard: m.einvoiceStandard,
    defaults: {
      functionalCurrency: m.currency || 'EUR',
      reportingCurrency: m.currency || 'EUR',
      fxSource: 'FRANKFURTER',
      dateFormat: 'DD/MM/YYYY',
      fiscalYearStartMonth: 1,
      fiscalYearLabel: '1 Jan – 31 Dec',
      defaultTimeZone: code === 'FR' ? 'Europe/Paris' : 'Europe/Berlin',
      accountingStandard: m.accStandard,
      defaultTaxRate: stdPct,
      einvoiceStandard: m.einvoiceStandard,
      einvoiceProvider: 'storecove',
      certProvider: 'EIDAS-QSEAL',
      returnType: m.returnType,
      returnMethod: 'OSS_ACCRUAL',
      cashDenominations: [500, 200, 100, 50, 20, 10, 5, 2, 1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01],
      accountRoles: {
        cash: '1000',
        cashDetail: '1000',
        bank: '1200',
        bankDetail: '1200',
        receivable: '1400',
        payable: '3300',
        revenue: '4000',
        cogs: '5000',
        opex: '6300',
        advance: '1500',
        otherIncome: '4800',
        equity: '2000',
        standardBadge: `CSDL Thực • ${m.accStandard}`,
        cashBookFormBadge: `${code} Fiscal Cash Ledger (${m.posRegime})`
      }
    },
    onboardingSchema: {
      selectLabel: `${m.name} (${code}) — EU VAT ${stdPct}%, EN 16931, OSS & ${m.posRegime}`,
      taxIdField: {
        label: `EU VAT Identification Number (${code})`,
        placeholder: `Ví dụ: ${vatPrefix}123456789`,
        lookupLabel: 'Kiểm tra VAT / VIES',
        lookupSupported: true,
        required: false,
        pattern: '^[A-Za-z]{2}[A-Za-z0-9+*]{5,14}$',
        errorMessage: `Mã số VAT ${code} phải bắt đầu bằng mã quốc gia 2 ký tự (VD: ${vatPrefix}...) hợp lệ theo VIES.`
      },
      placeholders: {
        companyName: `${m.name} Enterprise GmbH / SAS`,
        email: `finance@eu-${code.toLowerCase()}.eu`,
        address: `Business Street 10, ${m.name}`,
        phone: '+49 30 0000000',
        legalRep: 'Managing Director',
        storeName: `${m.name} Flagship`,
        deptCode: `${code}01`,
        warehouseCode: `WH-${code}`,
        siteCode: `SITE-${code}`
      },
      summaryHtml: `<strong>Chuẩn Liên minh Châu Âu (${m.name} — ${code}):</strong> Tự động nạp tiền tệ <strong>${m.currency}</strong>, Hệ thống tài khoản <strong>${m.accStandard}</strong>, Biểu thuế VAT (${stdPct}% / ${redPct}% / Reverse Charge AE / Union OSS), HĐĐT <strong>${m.einvoiceStandard}</strong> và chuẩn POS <strong>${m.posRegime}</strong>.`,
      accountingStandardOptions: [
        { value: m.accStandard, label: `${m.accStandard} (${m.name} National Statutory COA)` },
        { value: 'IFRS', label: 'EU-Adopted IFRS' }
      ],
      taxRateLabel: `Thuế suất VAT chuẩn (${code})`,
      taxRateOptions: [
        { value: stdPct, label: `${stdPct}% (Standard VAT Rate)` },
        { value: redPct, label: `${redPct}% (Reduced VAT Rate)` },
        { value: '0', label: '0% (Intra-EU B2B Reverse Charge / Export)' }
      ],
      einvoiceProviderLabel: `Peppol / EN 16931 Access Point (${m.einvoiceStandard})`,
      einvoiceProviderOptions: [
        { value: 'storecove', label: `Peppol BIS 3.0 / ${m.einvoiceStandard} Gateway` },
        { value: 'national_pdp', label: `${m.name} National Portal / PDP` },
        { value: 'NONE', label: 'Chưa kết nối / Cấu hình sau' }
      ],
      statutoryPanelTitle: `Cấu hình Thuế VAT, Union OSS & POS (${code} — ${m.posRegime})`,
      statutoryPanelBadge: `Simplified Cap €${m.simplifiedThresholdEur} • OSS €10k`,
      statutoryPanelHint: `Tuân thủ EU VAT Directive 2006/112/EC, ViDA, chuẩn EN 16931 (${m.einvoiceStandard}) và lưu trữ nhật ký POS ${m.posRegime}.`,
      statutoryFields: [
        {
          key: 'isOssRegistered',
          label: 'Đăng ký Union One-Stop Shop (OSS)',
          type: 'checkbox',
          defaultValue: true,
          checkboxLabel: 'Tự động tính VAT theo quốc gia người mua khi bán SaaS/B2C xuyên biên giới EU'
        },
        {
          key: 'accountingBasis',
          label: 'Phương pháp kê khai VAT',
          type: 'select',
          defaultValue: 'ACCRUAL',
          options: [
            { value: 'ACCRUAL', label: 'Accrual (Sollversteuerung / Débit)' },
            { value: 'CASH', label: 'Cash Accounting (Istversteuerung / Encaissement)' }
          ]
        },
        {
          key: 'posFiscalRegime',
          label: 'Chế độ ký số POS bán lẻ',
          type: 'text',
          defaultValue: m.posRegime,
          placeholder: m.posRegime,
          mono: true
        }
      ]
    },
    settingsSchema: {
      accountingTabTitle: `${m.name} (${code}) — ${m.accStandard} & EU VAT Directive Settings`,
      showTt99ConversionBanner: false,
      vatRateLabel: `Standard VAT Rate (${code} %)`,
      exciseSubtabLabel: 'EU Harmonised Excise',
      einvoiceFormLabel: `E-Invoice Profile (${m.einvoiceStandard})`,
      einvoiceSeriesLabel: 'Peppol / VIES VAT Endpoint',
      fxSourceOptions: [
        { value: 'FRANKFURTER', label: 'ECB / Frankfurter (Euro Reference Rates)' }
      ],
      certProviderOptions: [
        { value: '', label: '-- Để trống --' },
        { value: 'EIDAS-QSEAL', label: 'eIDAS Qualified Electronic Seal (QSeal)' },
        { value: m.posRegime, label: `${m.posRegime} Hardware/Cloud Signing Module` }
      ]
    },
    tableSchemas: {
      tax_schedule: {
        tabLabel: `${code} VAT, Reverse Charge & Union OSS`,
        searchPlaceholder: `Search VAT code (${code}_STD, EU_IC_RC, EU_OSS, EU_EXP)...`,
        groupFilterOptions: [
          { value: 'ALL', label: `All ${code} VAT Categories` },
          { value: 'OUTPUT_TAX', label: 'Domestic Output VAT / OSS' },
          { value: 'INPUT_TAX', label: 'Deductible Input VAT' },
          { value: 'REVERSE_CHARGE', label: 'Intra-EU Reverse Charge (Art. 196)' },
          { value: 'EXEMPT', label: 'Extra-EU Export / Exempt' }
        ],
        formFields: {
          codePlaceholder: `${code}_STD`,
          namePlaceholder: `Standard VAT ${stdPct}%`,
          accountPlaceholder: '1776',
          ratePlaceholder: `${stdPct}%`,
          subItemLabel: 'VAT Return Box',
          subItemPlaceholder: 'S1_DOMESTIC_NET',
          authorityLabel: 'Member State / VIES',
          legalBasisPlaceholder: 'EU VAT Directive 2006/112/EC'
        },
        columns: [
          { key: 'stt', label: 'STT', align: 'center', widthClass: 'w-10', mono: true },
          { key: 'taxCode', label: 'VAT Code', align: 'left', widthClass: 'w-24', mono: true, tone: 'emerald' },
          { key: 'accountCode', label: 'GL Acct', align: 'center', widthClass: 'w-20', mono: true },
          { key: 'accountNature', label: 'Side', align: 'center', widthClass: 'w-24', badge: true },
          { key: 'taxName', label: `${code} VAT Description`, align: 'left', minWidthClass: 'min-w-[200px]', secondaryKey: 'englishName' },
          { key: 'treasuryItemCode', label: 'Return Box', align: 'center', widthClass: 'w-28', mono: true, tone: 'sky', combineKey: 'chapterCode' },
          { key: 'defaultRate', label: 'VAT %', align: 'center', widthClass: 'w-24', mono: true, tone: 'rose' },
          { key: 'legalBasis', label: 'Directive / National Law', align: 'left', minWidthClass: 'min-w-[180px]' },
          { key: 'status', label: 'Status', align: 'center', widthClass: 'w-24', statusBadge: true }
        ]
      },
      chart_of_accounts: {
        tabLabel: `Chart of Accounts (${m.accStandard})`,
        searchPlaceholder: `Search ${m.accStandard} accounts...`,
        natureFilterOptions: [
          { value: 'ALL', label: 'All Normal Sides' },
          { value: 'Dư Nợ', label: 'Debit' },
          { value: 'Dư Có', label: 'Credit' },
          { value: 'Lưỡng tính', label: 'Both' }
        ],
        columns: [
          { key: 'stt', label: 'STT', align: 'center', widthClass: 'w-12', mono: true },
          { key: 'accountCode', label: `${m.accStandard} Code`, align: 'left', widthClass: 'w-24', mono: true },
          { key: 'accountName', label: 'Account Name', align: 'left', minWidthClass: 'min-w-[200px]' },
          { key: 'accountNature', label: 'Normal Side', align: 'center', widthClass: 'w-28', badge: true },
          { key: 'englishName', label: 'English Name', align: 'left', minWidthClass: 'min-w-[200px]' },
          { key: 'description', label: 'VAT / SAF-T Mapping', align: 'left', widthClass: 'w-32' },
          { key: 'status', label: 'Status', align: 'center', widthClass: 'w-28', statusBadge: true }
        ]
      },
      income_tax_brackets: {
        tabLabel: `Income Tax Brackets (${code})`,
        title: `${m.name} Statutory Income Tax Brackets (${m.currency})`,
        currencyCode: m.currency,
        amountStep: '500',
        monthlyHeader: `Monthly Bracket (${m.currency})`,
        yearlyHeader: `Annual Bracket (${m.currency})`,
        bracketLabel: 'Bracket',
        rateLabel: 'Marginal Rate (%)'
      },
      tax_returns: {
        returnType: m.returnType,
        title: `${m.name} Periodic VAT, EC Sales List & Union OSS Return`,
        boxes: [
          { code: 'S1_DOMESTIC_NET', label: 'Domestic Taxable Supplies (Net)', group: 'SALE', type: 'gross' },
          { code: 'S2_DOMESTIC_VAT', label: 'Domestic Output VAT Due', group: 'SALE', type: 'tax' },
          { code: 'B2B_IC_ESL', label: 'Intra-EU B2B Reverse Charge (ESL)', group: 'SALE', type: 'gross' },
          { code: 'OSS_B2C_VAT', label: 'Union OSS Destination B2C VAT', group: 'SALE', type: 'tax' },
          { code: 'EXP_NON_EU', label: 'Extra-EU Exports (Art. 146)', group: 'SALE', type: 'gross' },
          { code: 'P1_INPUT_VAT_DEDUCTIBLE', label: 'Deductible Input VAT', group: 'PURCHASE', type: 'tax' }
        ]
      }
    },
    statutoryDefaults: {
      taxCodes: [
        { code: 'EU_STD', name: `${code} Standard VAT (${stdPct}%)`, taxType: 'OUTPUT_TAX', taxGroup: 'OUTPUT_TAX', rate: m.standardRate, isRecoverable: false, peppolTaxCategory: 'S', glAccountCode: '2200', subItemCode: 'S1_DOMESTIC_NET', saleGrossBox: 'S1_DOMESTIC_NET', saleTaxBox: 'S2_DOMESTIC_VAT', purchaseGrossBox: 'P1_INPUT_VAT_DEDUCTIBLE', purchaseTaxBox: 'P1_INPUT_VAT_DEDUCTIBLE' },
        { code: 'EU_RED', name: `${code} Reduced VAT (${redPct}%)`, taxType: 'OUTPUT_TAX', taxGroup: 'OUTPUT_TAX', rate: m.reducedRate, isRecoverable: false, peppolTaxCategory: 'S', glAccountCode: '2200', subItemCode: 'S1_DOMESTIC_NET', saleGrossBox: 'S1_DOMESTIC_NET', saleTaxBox: 'S2_DOMESTIC_VAT', purchaseGrossBox: 'P1_INPUT_VAT_DEDUCTIBLE', purchaseTaxBox: 'P1_INPUT_VAT_DEDUCTIBLE' },
        { code: 'EU_IC_RC', name: 'Intra-EU B2B Reverse Charge (Art. 196)', taxType: 'REVERSE_CHARGE', taxGroup: 'REVERSE_CHARGE', rate: 0, isRecoverable: true, peppolTaxCategory: 'AE', glAccountCode: '2210', subItemCode: 'B2B_IC_ESL', saleGrossBox: 'B2B_IC_ESL', saleTaxBox: null, purchaseGrossBox: 'B2B_IC_ESL', purchaseTaxBox: null },
        { code: 'EU_OSS', name: 'Union OSS Cross-Border B2C SaaS/Sales', taxType: 'OUTPUT_TAX', taxGroup: 'OUTPUT_TAX', rate: m.standardRate, isRecoverable: false, peppolTaxCategory: 'S', glAccountCode: '2220', subItemCode: 'OSS_B2C_VAT', saleGrossBox: 'OSS_B2C_VAT', saleTaxBox: 'OSS_B2C_VAT', purchaseGrossBox: null, purchaseTaxBox: null },
        { code: 'EU_EXP', name: 'Extra-EU Export (Art. 146 — 0%)', taxType: 'EXEMPT', taxGroup: 'EXEMPT', rate: 0, isRecoverable: true, peppolTaxCategory: 'G', glAccountCode: '4100', subItemCode: 'EXP_NON_EU', saleGrossBox: 'EXP_NON_EU', saleTaxBox: null, purchaseGrossBox: null, purchaseTaxBox: null },
        { code: 'EU_INPUT', name: 'Deductible Domestic Input VAT', taxType: 'INPUT_TAX', taxGroup: 'INPUT_TAX', rate: m.standardRate, isRecoverable: true, peppolTaxCategory: 'S', glAccountCode: '1576', subItemCode: 'P1_INPUT_VAT_DEDUCTIBLE', saleGrossBox: null, saleTaxBox: null, purchaseGrossBox: 'P1_INPUT_VAT_DEDUCTIBLE', purchaseTaxBox: 'P1_INPUT_VAT_DEDUCTIBLE' }
      ]
    }
  };
}

for (const euCode of ['EU', 'DE', 'FR', 'IT', 'ES', 'NL']) {
  BUILTIN_COUNTRY_SCHEMAS[euCode] = buildEuMemberCountrySchema(euCode);
}

function buildGlobalPendingCountrySchema(rawCountryCode, metadata = {}) {
  const code = normalizeCountryCode(rawCountryCode || 'OTHER');
  if (BUILTIN_COUNTRY_SCHEMAS[code]) {
    return deepCloneJson(BUILTIN_COUNTRY_SCHEMAS[code]);
  }
  const currency = String(metadata.functionalCurrency || BUILTIN_CURRENCY_BY_COUNTRY[code] || '').trim().toUpperCase();
  const displayName = metadata.name || `${code} — Annam Gourmet Distribution System (Chờ cấu hình theo quốc gia)`;
  return {
    countryCode: code,
    name: displayName,
    shortName: metadata.shortName || code,
    status: metadata.status || 'PENDING_CONFIGURATION',
    badgeLabel: `${code} • Annam Gourmet Distribution System`,
    policyTitle: `Địa điểm ${code} — Annam Gourmet Distribution System (Thuế/TK chờ cấu hình)`,
    policyDescription: `Các bảng Thuế/Phí, Biểu thuế thu nhập, Thuế TTĐB, Hệ thống tài khoản và Loại tiền để trống chờ cấu hình theo luật ${code}; đã tự động nạp 5 danh mục vận hành quốc tế (Đơn vị tính, Chứng từ, Khoản mục chi phí, TSCĐ, Thu chi).`,
    applyPresetLabel: `Khôi phục mặc định Global (${code})`,
    taxEngine: metadata.taxEngine || 'GLOBAL_CUSTOMIZABLE',
    einvoiceStandard: metadata.einvoiceStandard || 'UBL_2_1_GENERIC',
    defaults: {
      functionalCurrency: currency,
      reportingCurrency: currency,
      fxSource: currency ? 'FRANKFURTER' : '',
      dateFormat: 'YYYY-MM-DD',
      fiscalYearStartMonth: Number(metadata.fiscalYearStartMonth || 1),
      fiscalYearLabel: '1 Jan – 31 Dec (Customizable)',
      defaultTimeZone: metadata.defaultTimeZone || 'AUTO',
      accountingStandard: metadata.accountingStandard || '',
      defaultTaxRate: metadata.defaultTaxRate || '',
      einvoiceStandard: metadata.einvoiceStandard || '',
      einvoiceProvider: '',
      certProvider: '',
      returnType: `${code}_TAX_RETURN`,
      returnMethod: 'STANDARD',
      cashDenominations: [100, 50, 20, 10, 5, 1],
      accountRoles: {
        cash: '1000',
        cashDetail: '1010',
        bank: '1020',
        bankDetail: '1020',
        receivable: '1200',
        payable: '2000',
        revenue: '4000',
        cogs: '5000',
        opex: '6000',
        advance: '1300',
        otherIncome: '4900',
        equity: '3000',
        standardBadge: `Global ERP • ${code}`,
        cashBookFormBadge: `${code} Cash Ledger`
      }
    },
    onboardingSchema: {
      selectLabel: `${code} — Để trống chờ cấu hình theo quốc gia`,
      taxIdField: {
        label: `Mã số thuế / Tax ID (${code})`,
        placeholder: `Tax ID / Business Registration (${code})`,
        lookupLabel: 'Kiểm tra mã thuế',
        lookupSupported: false,
        required: false,
        pattern: '^[A-Za-z0-9\\-./ ]{3,32}$',
        errorMessage: `Mã số thuế (${code}) phải từ 3 đến 32 ký tự hợp lệ.`
      },
      placeholders: {
        companyName: `Company Legal Name (${code})`,
        email: 'finance@company.com',
        address: 'Registered Business Address',
        phone: '+1 000 000 0000',
        legalRep: 'Authorized Representative',
        storeName: 'Main Branch / HQ',
        deptCode: 'MAIN',
        warehouseCode: 'WH-MAIN',
        siteCode: 'SITE-MAIN'
      },
      summaryHtml: `<strong>Địa điểm ${code} (Annam Gourmet Distribution System):</strong> Các bảng thuế/phí, biểu thuế thu nhập, thuế TTĐB, hệ thống tài khoản, danh sách loại tiền và cổng hóa đơn điện tử sẽ <strong>được để trống</strong> chờ cấu hình theo luật ${code}; tự động nạp <strong>5 danh mục vận hành quốc tế</strong> (Đơn vị tính ISO/SI, Chứng từ, Khoản mục chi phí COGS/OPEX, Loại TSCĐ IAS 16/38, Mã mục thu chi IAS 7).`,
      accountingStandardOptions: [
        { value: '', label: '-- Để trống (Cấu hình sau theo quốc gia) --' },
        { value: 'IFRS', label: 'IFRS Full Standard' },
        { value: 'CUSTOM', label: 'Local Accounting Standard (Custom)' }
      ],
      taxRateLabel: `Thuế suất mặc định (${code})`,
      taxRateOptions: [
        { value: '', label: '-- Để trống (Cấu hình sau) --' },
        { value: '0', label: '0%' },
        { value: '5', label: '5%' },
        { value: '7', label: '7%' },
        { value: '8', label: '8%' },
        { value: '9', label: '9%' },
        { value: '10', label: '10%' },
        { value: '15', label: '15%' },
        { value: '20', label: '20%' }
      ],
      einvoiceProviderLabel: `Cổng hóa đơn điện tử (${code})`,
      einvoiceProviderOptions: [
        { value: 'NONE', label: 'Chưa kết nối / Cấu hình sau' },
        { value: 'storecove', label: 'Storecove / Global Peppol AP' },
        { value: 'custom_api', label: 'Custom Tax Authority API' }
      ],
      statutoryPanelTitle: `Cấu hình Thuế & Pháp lý Quốc gia (${code} — Metadata-Driven)`,
      statutoryPanelBadge: currency ? `Tiền tệ: ${currency}` : 'Tùy biến theo quốc gia',
      statutoryPanelHint: `Khai báo các tham số thuế cơ bản cho ${code}. Toàn bộ mã thuế, cột bảng và chỉ tiêu tờ khai có thể bổ sung linh hoạt qua API/Settings.`,
      statutoryFields: [
        {
          key: 'corporateRegNo',
          label: `Số ĐKKD / Company Reg No. (${code})`,
          type: 'text',
          defaultValue: '',
          placeholder: 'Registration Number',
          mono: true
        },
        {
          key: 'isTaxRegistered',
          label: 'Trạng thái đăng ký thuế (VAT / GST / Sales Tax)',
          type: 'select',
          defaultValue: 'false',
          options: [
            { value: 'false', label: 'Chưa cấu hình / Chưa đăng ký' },
            { value: 'true', label: 'Đã đăng ký thuế' }
          ]
        },
        {
          key: 'accountingBasis',
          label: 'Phương pháp ghi nhận thuế',
          type: 'select',
          defaultValue: 'ACCRUAL',
          options: [
            { value: 'ACCRUAL', label: 'Accrual' },
            { value: 'CASH', label: 'Cash' }
          ]
        },
        {
          key: 'reportingFrequency',
          label: 'Tần suất báo cáo thuế',
          type: 'select',
          defaultValue: 'QUARTERLY',
          options: [
            { value: 'MONTHLY', label: 'Monthly' },
            { value: 'QUARTERLY', label: 'Quarterly' },
            { value: 'ANNUALLY', label: 'Annually' }
          ]
        },
        {
          key: 'einvoiceEndpointId',
          label: 'E-Invoice / Peppol Endpoint ID',
          type: 'text',
          defaultValue: '',
          placeholder: 'Tùy chọn',
          mono: true
        }
      ]
    },
    settingsSchema: {
      accountingTabTitle: `Tham số kế toán địa điểm ${code} (Global ERP)`,
      showTt99ConversionBanner: false,
      vatRateLabel: `Thuế suất mặc định (${code})`,
      exciseSubtabLabel: 'Excise / Special Tax',
      einvoiceFormLabel: 'Invoice Form / Template',
      einvoiceSeriesLabel: 'Invoice Series / Endpoint ID',
      fxSourceOptions: [
        { value: '', label: '-- Chưa cấu hình --' },
        { value: 'FRANKFURTER', label: 'Frankfurter (Global Reference FX)' }
      ],
      certProviderOptions: [
        { value: '', label: '-- Để trống (Chờ cấu hình theo quốc gia) --' },
        { value: 'GLOBAL-CA', label: 'Local / Global Digital Certificate Authority' }
      ]
    },
    tableSchemas: {
      tax_schedule: {
        tabLabel: `Bảng Thuế & Phí (${code})`,
        searchPlaceholder: `Tìm mã thuế, TK kế toán, chỉ tiêu tờ khai (${code})...`,
        groupFilterOptions: [
          { value: 'ALL', label: `Tất cả nhóm thuế (${code})` },
          { value: 'OUTPUT_TAX', label: 'Output Tax (Bán ra)' },
          { value: 'INPUT_TAX', label: 'Input Tax (Mua vào)' },
          { value: 'EXEMPT', label: 'Exempt / Zero Rated' },
          { value: 'WITHHOLDING_TAX', label: 'Withholding Tax' },
          { value: 'CUSTOM', label: 'Custom Tax Rule' }
        ],
        formFields: {
          codePlaceholder: 'TAX-STD',
          namePlaceholder: 'Standard Tax',
          accountPlaceholder: '2100',
          ratePlaceholder: '0%',
          subItemLabel: 'Box / Chỉ tiêu tờ khai',
          subItemPlaceholder: 'BOX_1',
          authorityLabel: 'Cơ quan thuế',
          legalBasisPlaceholder: `Theo luật thuế ${code}`
        },
        columns: [
          { key: 'stt', label: 'STT', align: 'center', widthClass: 'w-10', mono: true },
          { key: 'taxCode', label: 'Mã thuế', align: 'left', widthClass: 'w-24', mono: true, tone: 'emerald' },
          { key: 'accountCode', label: 'Tài khoản', align: 'center', widthClass: 'w-20', mono: true },
          { key: 'accountNature', label: 'Tính chất', align: 'center', widthClass: 'w-24', badge: true },
          { key: 'taxName', label: `Tên sắc thuế (${code})`, align: 'left', minWidthClass: 'min-w-[200px]', secondaryKey: 'englishName' },
          { key: 'treasuryItemCode', label: 'Mã chỉ tiêu / Box', align: 'center', widthClass: 'w-28', mono: true, tone: 'sky', combineKey: 'chapterCode' },
          { key: 'defaultRate', label: 'Thuế suất', align: 'center', widthClass: 'w-24', mono: true, tone: 'rose' },
          { key: 'legalBasis', label: 'Căn cứ pháp lý', align: 'left', minWidthClass: 'min-w-[180px]' },
          { key: 'status', label: 'Trạng thái', align: 'center', widthClass: 'w-24', statusBadge: true }
        ]
      },
      chart_of_accounts: {
        tabLabel: `Hệ Thống Tài Khoản (${code})`,
        searchPlaceholder: `Tìm số tài khoản, tên tài khoản (${code})...`,
        natureFilterOptions: [
          { value: 'ALL', label: 'Tất cả tính chất' },
          { value: 'Dư Nợ', label: 'Debit' },
          { value: 'Dư Có', label: 'Credit' },
          { value: 'Lưỡng tính', label: 'Both' }
        ],
        columns: [
          { key: 'stt', label: 'STT', align: 'center', widthClass: 'w-12', mono: true },
          { key: 'accountCode', label: 'Account Code', align: 'left', widthClass: 'w-24', mono: true },
          { key: 'accountName', label: 'Account Name', align: 'left', minWidthClass: 'min-w-[200px]' },
          { key: 'accountNature', label: 'Normal Side', align: 'center', widthClass: 'w-28', badge: true },
          { key: 'englishName', label: 'English Name', align: 'left', minWidthClass: 'min-w-[200px]' },
          { key: 'description', label: 'Description', align: 'left', widthClass: 'w-32' },
          { key: 'status', label: 'Status', align: 'center', widthClass: 'w-28', statusBadge: true }
        ]
      },
      income_tax_brackets: {
        tabLabel: `Biểu Thuế Thu Nhập (${code})`,
        title: `Personal Income Tax Brackets (${currency || code})`,
        currencyCode: currency || code,
        amountStep: '100',
        monthlyHeader: `Monthly Bracket (${currency || code})`,
        yearlyHeader: `Annual Bracket (${currency || code})`,
        bracketLabel: 'Bracket',
        rateLabel: 'Rate (%)'
      },
      tax_returns: {
        returnType: metadata.returnType || `${code}_TAX_RETURN`,
        title: metadata.returnTitle || `Statutory Tax Return (${code})`,
        boxes: Array.isArray(metadata.returnBoxes) ? deepCloneJson(metadata.returnBoxes) : []
      }
    },
    statutoryDefaults: {
      taxCodes: []
    }
  };
}

const INVOICE_PRESET_COUNTRIES = ['GB', 'SG', 'JP', 'RU', 'CA', 'OTHER'];

for (const code of INVOICE_PRESET_COUNTRIES) {
  const preset = invoiceCountryPreset(code);
  const base = buildGlobalPendingCountrySchema(code);
  const label = `${preset.name} (${code})`;
  const rateOptions = code === 'CA' ? [] : [...new Set(preset.rates
    .filter(([suffix, , , , effectiveTo]) => suffix !== 'EXEMPT' && !effectiveTo)
    .map(([, rate]) => rate))];
  const fields = preset.fields.map(([key, fieldLabel, options]) => ({
    key,
    label: fieldLabel,
    type: options ? 'select' : 'text',
    defaultValue: options ? options[0][0] : '',
    ...(options ? { options: options.map(([value, text]) => ({ value, label: text })) } : {})
  }));
  const standard = `${code}_INVOICE_PROFILE`;
  BUILTIN_COUNTRY_SCHEMAS[code] = deepMergeSchema(base, {
    name: label,
    shortName: label,
    status: code === 'OTHER' ? 'PENDING_CONFIGURATION' : 'READY',
    badgeLabel: `${code} • ${preset.taxName}`,
    policyTitle: preset.form,
    policyDescription: preset.guide,
    taxEngine: code === 'OTHER' ? base.taxEngine : `${code}_CONFIGURED_TAX_CODES`,
    einvoiceStandard: standard,
    invoiceProfile: { ...preset, standard, electronicSubmission: 'UNCONFIGURED' },
    defaults: {
      reportingCurrency: preset.currency || '',
      defaultTimeZone: preset.timeZone || 'AUTO',
      defaultTaxRate: preset.standardRate,
      einvoiceStandard: standard,
      einvoiceProvider: 'NONE',
      ...(code === 'RU' ? { fxSource: '' } : {})
    },
    onboardingSchema: {
      selectLabel: `${label} — ${preset.form}`,
      taxIdField: preset.pattern ? {
        label: preset.taxId,
        placeholder: preset.example,
        pattern: preset.pattern,
        errorMessage: `Số đăng ký thuế phải theo định dạng ${preset.taxId}.`
      } : {},
      summaryHtml: preset.guide,
      taxRateLabel: `${preset.taxName} (${code})`,
      taxRateOptions: [
        { value: '', label: 'Theo mã thuế của giao dịch' },
        ...rateOptions.map(value => ({ value, label: `${value}%` }))
      ],
      einvoiceProviderOptions: [{ value: 'NONE', label: 'Chưa kết nối nhà cung cấp' }],
      statutoryPanelTitle: preset.form,
      statutoryPanelHint: preset.guide,
      statutoryFields: [
        ...base.onboardingSchema.statutoryFields.filter(field => ['isTaxRegistered', 'accountingBasis', 'reportingFrequency'].includes(field.key)),
        ...fields,
        ...(preset.endpoint ? [{ key: 'einvoiceEndpointId', label: preset.endpoint, type: 'text', defaultValue: '' }] : [])
      ]
    },
    settingsSchema: {
      vatRateLabel: `${preset.taxName} (${code})`,
      einvoiceFormLabel: preset.form,
      einvoiceSeriesLabel: preset.endpoint || 'Số / Ký hiệu hóa đơn'
    },
    statutoryDefaults: {
      taxCodes: [...preset.rates.filter(([suffix]) => suffix !== 'QST'),
        ...(code === 'OTHER' ? [] : [['OUTSIDE', '0', 'Outside scope']])].map(([suffix, rate, name, effectiveFrom, effectiveTo]) => ({
        code: `${code}_${suffix}`,
        name: `${preset.taxName} — ${name}`,
        rate: Number(rate) / 100,
        taxType: ['EXEMPT', 'OUTSIDE'].includes(suffix) ? 'EXEMPT' : 'OUTPUT_TAX',
        taxGroup: ['EXEMPT', 'OUTSIDE'].includes(suffix) ? 'EXEMPT' : 'OUTPUT_TAX',
        peppolTaxCategory: suffix === 'OUTSIDE' ? 'O' : (suffix === 'EXEMPT' ? 'E' : (Number(rate) === 0 ? 'Z' : 'S')),
        authorityCode: preset.authority,
        legalBasis: preset.sources[0] || '',
        isRecoverable: false,
        effectiveFrom,
        effectiveTo
      }))
    }
  });
}

function listBuiltinCountryCodes() {
  return ['VN', 'AU', 'US', 'EU', 'DE', 'FR', 'IT', 'ES', 'NL', 'GB', 'SG', 'JP', 'RU', 'CA', 'OTHER'];
}

function getBuiltinCountrySchema(rawCountryCode) {
  const code = normalizeCountryCode(rawCountryCode || 'VN');
  if (BUILTIN_COUNTRY_SCHEMAS[code]) {
    return deepCloneJson(BUILTIN_COUNTRY_SCHEMAS[code]);
  }
  return buildGlobalPendingCountrySchema(code);
}

function listBuiltinCountrySchemas() {
  return listBuiltinCountryCodes().map(code => getBuiltinCountrySchema(code));
}

module.exports = {
  BUILTIN_COUNTRY_SCHEMAS,
  BUILTIN_CURRENCY_BY_COUNTRY,
  COMMON_GLOBAL_TIMEZONES,
  INVOICE_PRESET_COUNTRIES,
  buildGlobalPendingCountrySchema,
  deepCloneJson,
  deepMergeSchema,
  getBuiltinCountrySchema,
  listBuiltinCountryCodes,
  listBuiltinCountrySchemas,
  normalizeCountryCode
};
