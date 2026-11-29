function invoiceCountryPreset_(country) {
  const presets = {
    GB: {
      name: 'United Kingdom', currency: 'GBP', timeZone: 'Europe/London',
      authority: 'HMRC', taxName: 'VAT', taxId: 'VAT registration number', example: 'GB123456789',
      pattern: '^(?:GB|XI)?(?:[0-9]{9}|[0-9]{12}|(?:GD|HA)[0-9]{3})$',
      form: 'UK VAT Invoice', standardRate: '20',
      rates: [['STD', '20', 'Standard'], ['RED', '5', 'Reduced'], ['ZERO', '0', 'Zero-rated'], ['EXEMPT', '0', 'Exempt']],
      fields: [['invoiceMode', 'Loại hóa đơn', [['FULL', 'Full VAT invoice'], ['SIMPLIFIED', 'Simplified VAT invoice (≤ GBP 250 khi đủ điều kiện)']]]],
      guide: 'Hóa đơn VAT đầy đủ có số liên tục duy nhất, ngày lập và thời điểm cung ứng, tên/địa chỉ hai bên, VAT ID người bán, chi tiết hàng hóa, tổng trước thuế và VAT quy đổi GBP. Hóa đơn đơn giản áp dụng khi đủ điều kiện, tối đa GBP 250 đã gồm VAT. HMRC có lộ trình hóa đơn điện tử từ 01/04/2029.',
      sources: ['https://www.gov.uk/guidance/vat-guide-notice-700#section16', 'https://www.gov.uk/vat-rates', 'https://www.gov.uk/government/publications/e-invoicing-implementation-roadmap/roadmap-for-e-invoicing-implementation']
    },
    SG: {
      name: 'Singapore', currency: 'SGD', timeZone: 'Asia/Singapore',
      authority: 'IRAS', taxName: 'GST', taxId: 'GST registration number', example: 'M91234567X',
      pattern: '^[A-Z0-9]{8,12}$',
      form: 'Singapore GST Tax Invoice', standardRate: '9',
      rates: [['STD', '9', 'Standard từ 01/01/2024', '2024-01-01'], ['STD_2023', '8', 'Standard năm 2023', '2023-01-01', '2023-12-31'], ['ZERO', '0', 'Zero-rated'], ['EXEMPT', '0', 'Exempt']],
      endpoint: 'InvoiceNow / Peppol ID',
      fields: [['corporateRegNo', 'Unique Entity Number (UEN)'], ['invoiceMode', 'Loại hóa đơn', [['FULL', 'Tax Invoice'], ['SIMPLIFIED', 'Simplified Tax Invoice (≤ SGD 1.000 khi đủ điều kiện)']]]],
      guide: 'Tax Invoice thể hiện tiêu đề, số và ngày hóa đơn, thông tin hai bên, GST registration number người bán, hàng hóa, thuế suất và tổng trước/sau GST. Hóa đơn đơn giản áp dụng khi đủ điều kiện, tối đa SGD 1.000 đã gồm GST. Kiểm tra thời điểm áp dụng InvoiceNow theo diện đăng ký GST với IRAS.',
      sources: ['https://www.iras.gov.sg/taxes/goods-services-tax-%28gst%29/basics-of-gst/invoicing-price-display-and-record-keeping/invoicing-customers', 'https://www.iras.gov.sg/taxes/goods-services-tax-%28gst%29/gst-invoicenow-requirement']
    },
    JP: {
      name: 'Japan', currency: 'JPY', timeZone: 'Asia/Tokyo',
      authority: 'NTA', taxName: 'Consumption Tax', taxId: 'Qualified Invoice registration number', example: 'T1234567890123',
      pattern: '^T[0-9]{13}$',
      form: '適格請求書 / Qualified Invoice', standardRate: '10',
      rates: [['STD', '10', 'Standard'], ['RED', '8', 'Reduced'], ['EXEMPT', '0', 'Exempt']],
      endpoint: 'Peppol ID (nếu sử dụng)',
      fields: [['invoiceMode', 'Loại hóa đơn', [['FULL', '適格請求書 / Qualified Invoice'], ['SIMPLIFIED', '適格簡易請求書 / Dành cho ngành đủ điều kiện']]]],
      guide: 'Qualified Invoice có tên và số đăng ký người bán, ngày giao dịch, tên người mua, nội dung giao dịch, dấu hiệu cho hàng thuế suất giảm, tổng tiền và thuế theo từng mức 10%/8%. Làm tròn xuống một lần cho mỗi mức thuế suất trên hóa đơn JPY. Mẫu đơn giản dành cho ngành đủ điều kiện. NTA công bố thay đổi tạm thời cho thực phẩm và đồ uống từ 01/04/2027.',
      sources: ['https://www.nta.go.jp/taxes/shiraberu/zeimokubetsu/shohi/keigenzeiritsu/invoice_about.htm', 'https://www.nta.go.jp/taxes/shiraberu/taxanswer/shohi/6371.htm', 'https://www.nta.go.jp/taxes/shiraberu/taxanswer/shohi/6303.htm']
    },
    RU: {
      name: 'Russia', currency: 'RUB', timeZone: 'Europe/Moscow',
      authority: 'ФНС России', taxName: 'НДС', taxId: 'ИНН / INN', example: '1234567890',
      pattern: '^(?:[0-9]{10}|[0-9]{12})$',
      form: 'Счёт-фактура / УПД', standardRate: '22',
      rates: [['STD_2026', '22', 'Standard từ 01/01/2026', '2026-01-01'], ['STD_HISTORICAL', '20', 'Standard trước 2026', '2019-01-01', '2025-12-31'], ['RED', '10', 'Reduced'], ['ZERO', '0', 'Zero-rated'], ['EXEMPT', '0', 'Exempt'], ['USN_5', '5', 'УСН khi đủ điều kiện'], ['USN_7', '7', 'УСН khi đủ điều kiện']],
      endpoint: 'Mã định danh ЭДО / EDI',
      fields: [['kpp', 'КПП / KPP (nếu áp dụng)'], ['taxRegime', 'Chế độ thuế', [['STANDARD', 'Chế độ thông thường'], ['USN', 'УСН']]]],
      guide: 'Áp dụng mẫu theo Điều 169 và Nghị định 1137, gồm thông tin hai bên (ИНН/КПП khi áp dụng), số/ngày, tiền tệ, hàng hóa, tiền trước thuế, thuế suất và tiền НДС. Thuế chuẩn 22% áp dụng theo ngày cung ứng từ 01/01/2026. Xử lý riêng các trường hợp ứng trước, điều chỉnh và truy xuất nguồn gốc.',
      sources: ['https://www.nalog.gov.ru/rn77/about_fts/about_nalog/16594097/', 'https://www.nalog.gov.ru/rn77/related_activities/spt/16645100/']
    },
    CA: {
      name: 'Canada', currency: 'CAD', timeZone: 'America/Toronto',
      authority: 'CRA / Revenu Québec', taxName: 'GST/HST', taxId: 'GST/HST program account', example: '123456789RT0001',
      pattern: '^[0-9]{9}RT[0-9]{4}$',
      form: 'GST/HST Invoice', standardRate: '',
      rates: [['GST', '5', 'GST'], ['HST_ON', '13', 'HST Ontario'], ['HST_NS', '14', 'HST Nova Scotia từ 01/04/2025', '2025-04-01'], ['HST_NS_HISTORICAL', '15', 'HST Nova Scotia trước 01/04/2025', '', '2025-03-31'], ['HST_NB_NL_PE', '15', 'HST New Brunswick / Newfoundland and Labrador / Prince Edward Island'], ['QST', '9.975', 'QST Québec, khai báo riêng với GST'], ['ZERO', '0', 'Zero-rated'], ['EXEMPT', '0', 'Exempt']],
      fields: [['qstRegistrationNumber', 'Số đăng ký QST (nếu áp dụng)'], ['province', 'Tỉnh/bang của cơ sở', [['', 'Chọn tỉnh/bang'], ...['AB', 'BC', 'MB', 'NB', 'NL', 'NS', 'NT', 'NU', 'ON', 'PE', 'QC', 'SK', 'YT'].map(code => [code, code])]]],
      guide: 'Xác định GST/HST theo nơi cung ứng của giao dịch. Ngưỡng thông tin chứng từ hỗ trợ ITC là CAD 100 và CAD 500 theo CRA. Québec có thể cần tính đồng thời GST và QST trên cùng giá bán. Kiểm tra thêm PST/RST và yêu cầu WEB-SRM cho cơ sở Québec thuộc diện bắt buộc.',
      sources: ['https://www.canada.ca/en/revenue-agency/services/tax/businesses/topics/gst-hst-businesses/charge-collect-place-supply.html', 'https://www.canada.ca/en/revenue-agency/services/tax/businesses/topics/gst-hst-businesses/calculate-prepare-report/input-tax-credit.html', 'https://www.revenuquebec.ca/en/businesses/consumption-taxes/gsthst-and-qst/collecting-gst-and-qst/calculating-the-taxes/']
    },
    OTHER: {
      name: 'Quốc gia khác', taxName: 'Thuế địa phương', form: 'Hóa đơn cấu hình thủ công',
      standardRate: '', rates: [],
      fields: [['taxJurisdiction', 'Quốc gia / khu vực thuế thực tế'], ['localInvoiceStandard', 'Chuẩn hóa đơn địa phương'], ['localLegalBasis', 'Căn cứ pháp lý / URL cơ quan thuế']],
      guide: 'Khai báo khu vực thuế, đồng tiền, mã thuế, trường hóa đơn và căn cứ pháp lý tại nơi cung ứng trước khi phát hành.',
      sources: []
    }
  };
  return Object.prototype.hasOwnProperty.call(presets, country) ? presets[country] : null;
}

if (typeof module !== 'undefined' && module.exports) module.exports = invoiceCountryPreset_;
