-- ==========================================================================
-- SQL SCRIPT: Seed Data for Supabase Table `context_memory`
-- Cơ sở dữ liệu: https://fhgzkztnaetjemcchvnk.supabase.co
-- Phân hệ: Quickapp - Annam Gourmet Distribution System
-- Mục đích: Nạp tri thức doanh nghiệp chuẩn hóa phục vụ Enterprise RAG
-- ==========================================================================

-- 1. Đảm bảo bảng `context_memory` tồn tại với đầy đủ cấu trúc
CREATE TABLE IF NOT EXISTS public.context_memory (
    id BIGSERIAL PRIMARY KEY,
    topic TEXT NOT NULL,
    domain_knowledge TEXT NOT NULL,
    system_rules JSONB DEFAULT '[]'::jsonb,
    workflow_steps JSONB DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Tạo chỉ mục tìm kiếm văn bản (Full-text & ILIKE search index) để tăng tốc độ truy vấn RAG
CREATE INDEX IF NOT EXISTS idx_context_memory_topic ON public.context_memory USING gin (to_tsvector('simple', topic));
CREATE INDEX IF NOT EXISTS idx_context_memory_domain ON public.context_memory USING gin (to_tsvector('simple', domain_knowledge));

-- 2. Xóa các bản ghi mẫu cũ nếu có để tránh trùng lặp
DELETE FROM public.context_memory WHERE topic LIKE 'Annam Gourmet%';

-- 3. Nạp dữ liệu mẫu đáp ứng toàn diện các nghiệp vụ Workflow Automation

-- NGHIỆP VỤ 1: KIỂM SOÁT HẠN SỬ DỤNG & CẬN DATE (FEFO AUTOMATION)
INSERT INTO public.context_memory (topic, domain_knowledge, system_rules, workflow_steps)
VALUES (
    'Annam Gourmet - Kiểm soát Hạn sử dụng FEFO & Xử lý Cận Date',
    'Quy chuẩn quản lý hạn sử dụng hàng hóa tại Annam Gourmet Distribution System áp dụng nguyên tắc FEFO (First Expired, First Out - Hàng có date gần nhất xuất trước). Hệ thống tự động phân loại hạn sử dụng thành 4 thang cảnh báo thời gian thực:
1. Cấp độ 1 - Cận date khẩn cấp (<= 15 ngày): Cảnh báo đỏ. Bắt buộc dán tem chiết khấu giảm giá 25% theo bảng discountConfig hoặc lập phiếu xuất hủy với Reason Code CO02 (Expired Date).
2. Cấp độ 2 - Cận date cao điểm (16 đến 30 ngày): Cảnh báo cam. Kích hoạt chương trình giảm giá 20% cho toàn bộ nhóm hàng hoặc luân chuyển sang chi nhánh có sức mua cao.
3. Cấp độ 3 - Cận date theo dõi (31 đến 60 ngày): Cảnh báo vàng. Áp dụng mức giảm giá 15% kích cầu tiêu thụ.
4. Cấp độ 4 - Kế hoạch bán hàng (61 đến 90 ngày): Cảnh báo xanh. Áp dụng mức giảm giá 10% cho các mặt hàng nhập khẩu số lượng lớn.
Chính sách chiết khấu cận date được quản lý tập trung trên Google Sheets discountConfig và tự động đồng bộ về từng quầy POS.',
    '["Hàng cận date dưới 15 ngày bắt buộc phải dán tem vàng chiết khấu 25% hoặc xuất hủy CO02", "Tuyệt đối không lưu hành hoặc trưng bày hàng hóa đã quá hạn sử dụng trên kệ bán lẻ", "Nguyên tắc FEFO là bắt buộc: Nhân viên xếp hàng mới vào phía sau, kéo hàng có date gần hơn ra phía trước", "Mọi thay đổi mức chiết khấu cận date phải nằm trong khung chính sách của bảng discountConfig"]'::jsonb,
    '["Bước 1: Nhân viên truy cập phân hệ Kiểm soát Date (view_expiry_control) hàng ngày", "Bước 2: Hệ thống tự động quét lô hàng và nhóm theo 4 mốc (15, 30, 60, 90 ngày)", "Bước 3: Tự động kích hoạt chương trình giảm giá từ discountConfig", "Bước 4: In tem giá giảm (Tag Price Discount) dán trực tiếp lên sản phẩm", "Bước 5: Với hàng hỏng hoặc hết date, tạo phiếu xuất hủy với Reason Code CO02 hoặc CO01"]'::jsonb
);

-- NGHIỆP VỤ 2: QUẢN LÝ KHO & LUÂN CHUYỂN HÀNG HÓA (MOVEMENT & REASON CODES)
INSERT INTO public.context_memory (topic, domain_knowledge, system_rules, workflow_steps)
VALUES (
    'Annam Gourmet - Quản lý Kho, Luân chuyển Hàng hóa & Mã Lý Do Xuất',
    'Quy trình vận hành kho và luân chuyển hàng hóa (Movement Logistics) tại Annam Gourmet được tự động hóa dựa trên cấu hình Config_Warehouse theo từng chi nhánh:
- Store Hanoi Centre (175 Nguyễn Thái Học, Hà Nội): Dept RGSTBP | Warehouse S01_17 | Site HANATBP
- Store Syrena (51 Xuân Diệu, Tây Hồ, Hà Nội): Dept RGSHN | Warehouse S01_17 | Site HANAHNO
- Store Vincom Plaza Long Biên (Hà Nội): Dept RGSVLB | Warehouse S01_17 | Site HANAVLB
- Store Phú Mỹ Hưng (Quận 7, TP.HCM): Dept RGSPMH | Warehouse S02_14 | Site SGNAPMH
Danh mục Mã lý do (Reason Codes) chuẩn hóa:
- CO01 (Damaged): Hàng hóa bị hỏng, móp méo, vỡ bao bì hoặc biến chất trong quá trình lưu kho/vận chuyển.
- CO02 (Expired Date): Hàng hóa hết hạn sử dụng không thể tiếp tục kinh doanh.
- CO03 (Stock Correction): Điều chỉnh sai lệch số lượng sau các kỳ kiểm kê định kỳ hoặc đột xuất.
- B120 (Others material): Xuất sử dụng nội bộ, tài trợ sự kiện, mẫu thử hoặc vật tư phụ trợ.
Chứng từ luân chuyển (Movement Voucher) tự động sinh mã định danh và lưu trữ bất biến (append-only ledger) trên Google Sheets WarehouseLog.',
    '["Mọi phiếu luân chuyển (Movement Voucher) bắt buộc phải có đủ thông tin Site, Dept và Warehouse chuẩn xác", "Luân chuyển liên chi nhánh bắt buộc phải có xác nhận 2 đầu: Thủ kho xuất ký giao và Thủ kho nhận ký nhận", "Phiếu cân đối kiểm kê CO03 chỉ có hiệu lực khi có chữ ký duyệt của Cửa hàng trưởng (Store Manager)", "Không được chỉnh sửa trực tiếp các dòng phiếu đã Post; mọi sai sót phải xử lý bằng phiếu đảo (Reversal Voucher)"]'::jsonb,
    '["Bước 1: Mở phân hệ Luân chuyển Kho (view_movement / openMovementWorkspace)", "Bước 2: Chọn Chi nhánh xuất và Chi nhánh nhập (hệ thống tự điền Site, Dept, Warehouse)", "Bước 3: Quét mã Barcode hoặc nhập Product ID từ Sheet Query result", "Bước 4: Nhập số lượng thực tế cần chuyển và chọn Reason Code tương ứng", "Bước 5: Lưu bản nháp (Draft) -> Trưởng ca kiểm tra (Submit) -> Đóng sổ chứng từ (Posted)"]'::jsonb
);

-- NGHIỆP VỤ 3: BÁN LẺ POS, THU NGÂN & BÁO GIÁ VÙNG MIỀN
INSERT INTO public.context_memory (topic, domain_knowledge, system_rules, workflow_steps)
VALUES (
    'Annam Gourmet - Bán lẻ POS, Thu ngân Annam Gourmet Distribution System & Giá Vùng Miền',
    'Hệ thống bán lẻ Annam Gourmet Retail POS vận hành theo tiêu chuẩn Cloud POS Annam Gourmet Distribution System:
1. Chính sách giá vùng miền:
- Khu vực Hà Nội: Áp dụng giá cột Hanoi Sales Price (giá đã gồm VAT) và Hanoi Sales Price Exclude Vat (giá trước VAT).
- Khu vực TP.HCM: Áp dụng giá cột HCM Sales Price (giá đã gồm VAT) và HCM Sales Price Exclude Vat (giá trước VAT).
2. Phân loại thuế suất VAT:
- VATIT8 (8%): Nhóm thực phẩm chế biến, đồ khô đóng gói, bánh kẹo tiêu chuẩn.
- VATIT10 (10%): Nhóm rượu vang, bia nhập khẩu, đồ uống có cồn, hóa mỹ phẩm, đồ gia dụng.
- VATIT0 (0%): Nhóm nông sản, rau củ quả tươi sống, thịt cá tươi sơ chế thô.
3. Đơn hàng treo (SuspendedBills): Cho phép thu ngân lưu tạm giỏ hàng của khách đang chờ cân đồ hoặc chọn thêm để phục vụ khách tiếp theo mà không làm nghẽn quầy thanh toán.
4. Giao hàng tận nhà (Delivery Note): Miễn phí bán kính 5km cho đơn hàng đạt giá trị từ 1.000.000đ trở lên; các km tiếp theo tính theo biểu phí đối tác vận chuyển Grab/Ahamove.',
    '["Thu ngân bắt buộc phải kiểm tra đúng vùng giá chi nhánh (HN hoặc HCM) trước khi mở ca thanh toán", "Xuất hóa đơn điện tử E-Invoice phải lấy đúng tên tiếng Việt tại cột Product Name Vi E Invoice", "Chiết khấu giảm giá đơn hàng bắt buộc phải có mã phê duyệt của Quản lý ca hoặc thẻ VIP", "Mỗi hóa đơn bán ra phải tự động cập nhật giảm trừ tồn kho khả dụng tại chi nhánh tương ứng"]'::jsonb,
    '["Bước 1: Thu ngân đăng nhập ca làm việc và mở màn hình Bán lẻ POS (openModuleRetailPos)", "Bước 2: Quét mã vạch sản phẩm (hệ thống tự lấy giá theo vùng HN/HCM và phân tách tiền thuế VAT)", "Bước 3: Áp dụng mã giảm giá, thẻ khách hàng thân thiết Annam Gourmet Club nếu có", "Bước 4: Khách hàng chọn thanh toán: Tiền mặt, Thẻ POS, Chuyển khoản VietQR, Ví điện tử", "Bước 5: In hóa đơn thanh toán, tự động in tem kệ giá (Tag Price) hoặc Delivery Note nếu cần"]'::jsonb
);

-- NGHIỆP VỤ 4: LOUNGE, ĐỊNH LƯỢNG BOM & SỔ KIỂM THỰC 3 BƯỚC FOOD SAFETY
INSERT INTO public.context_memory (topic, domain_knowledge, system_rules, workflow_steps)
VALUES (
    'Annam Gourmet - Lounge, Định lượng BOM & Sổ Kiểm Thực 3 Bước An Toàn Thực Phẩm',
    'Phân hệ ẩm thực Annam Gourmet Lounge tích hợp tự động hóa quy trình quản lý bếp, quầy bar và an toàn thực phẩm:
1. Định lượng nguyên vật liệu tự động (BOM_Config):
- Khi bán một món thành phẩm cha (ParentCode) như:
  • F167398 (Combo bánh mì nguội kẹp)
  • F202375 (Combo bánh sừng trâu lạnh)
  • F169024 (Combo bánh mì kẹp nướng)
  • F166025 (Xà lách trái cây nhiệt đới)
Hệ thống tự động bung danh mục nguyên liệu con (ChildCode) để trừ kho: Bánh mì baguette, phô mai lát, xốt Aji-Mayo, rau xà lách, cà chua, dưa leo, thịt nguội, trái olive, sốt chanh leo...
2. Quy trình Sổ kiểm thực 3 bước theo chuẩn Bộ Y Tế (AutomateConfig & FoodSafetyLog):
- Bước 1.1: Kiểm thực nguyên liệu tươi sống (Bánh mì baguette Montclair, bánh Panini, bánh sừng trâu, sữa tươi tiệt trùng Emborg... kiểm tra nhiệt độ, bao bì, hạn sử dụng trong ngày hoặc 2 ngày, phân công Head Chef/Sous Chef ghi nhận).
- Bước 1.2: Kiểm thực nguyên liệu khô và gia vị (Gạo ST25, tiêu sọ, muối tinh Hải Âu, bột canh Hải Châu, dầu ăn Meizan Gold, xì dầu, tương cà Cholimex, tương ớt, mật ong Long Xương, dầu olive Latino Bella, giấm Balsamic Ortalli, mù tạt Dijon Maille, sữa đặc Ngôi Sao Phương Nam...).
- Bước 2: Kiểm thực trong quá trình chế biến và bày bán (Nhiệt độ sôi, cảm quan, thời gian sử dụng trong ngày).
- Bước 3: Kiểm thực ăn uống và lưu mẫu thức ăn (Lưu mẫu thức ăn tối thiểu 24 giờ ở nhiệt độ dưới 5 độ C, niêm phong hộp mẫu có chữ ký kiểm nghiệm).',
    '["Mọi món ăn, thức uống tại quầy Lounge bắt buộc phải có công thức BOM định lượng trên hệ thống", "Sổ kiểm thực 3 bước phải được ghi chép và ký xác nhận hàng ngày bởi Bếp trưởng hoặc Bếp phó", "Hộp lưu mẫu thức ăn Bước 3 phải lưu tối thiểu 24 giờ trong tủ mát chuyên dụng dưới 5 độ C", "Nguyên liệu tươi sống Bước 1.1 không đạt cảm quan hoặc quá hạn phải lập biên bản loại bỏ ngay"]'::jsonb,
    '["Bước 1: Tiếp nhận nguyên vật liệu đầu ngày, kiểm tra cảm quan và nhập Sổ Bước 1.1 & Bước 1.2", "Bước 2: Bếp tiến hành sơ chế và chế biến theo định lượng BOM quy chuẩn", "Bước 3: Ghi nhận Bước 2 (Chế biến) và niêm phong hộp mẫu thức ăn Bước 3 cất tủ lưu mẫu", "Bước 4: Khi khách gọi món tại POS, hệ thống tự động xuất trừ kho nguyên vật liệu tương ứng", "Bước 5: Sau 24 giờ, tiến hành hủy mẫu lưu nếu không có sự cố vệ sinh an toàn thực phẩm"]'::jsonb
);

-- NGHIỆP VỤ 5: CHUỖI CUNG ỨNG, ĐỀ XUẤT NHẬP HÀNG & MUA HÀNG (PO)
INSERT INTO public.context_memory (topic, domain_knowledge, system_rules, workflow_steps)
VALUES (
    'Annam Gourmet - Chuỗi Cung Ứng, Đề Xuất Nhập Hàng & Quản Lý Đơn PO',
    'Quy trình quản lý chuỗi cung ứng và mua hàng hóa nhập khẩu / nội địa tại Annam Gourmet:
1. Trạng thái thu mua sản phẩm (Purchasing Status - Cột AU trong Sheet Query result):
- Active: Sản phẩm đang hoạt động, được phép đặt hàng mới và phân phối trên toàn hệ thống.
- Blocked: Tạm khóa thu mua (do nhà cung cấp đứt gãy nguồn cung, chờ kiểm định vệ sinh hoặc giá biến động lớn).
- Cancel: Ngừng kinh doanh hoàn toàn, hệ thống tự động chặn tạo đơn PO mới.
2. Tiền tệ mua hàng (Purchase Currency Id): EUR (Hàng châu Âu: Pháp, Ý, Tây Ban Nha), USD, AUD, JPY, VND... Quy đổi sang VND theo tỷ giá ngày ký nhận hàng kho.
3. Tự động hóa đề xuất nhập hàng (Min/Max Replenishment Engine):
Hệ thống tự động tính toán nhu cầu đặt hàng dựa trên công thức:
Số lượng đề xuất = (Định mức tồn Max - Tồn kho thực tế - Hàng đang giao trên đường) + Dự báo bán hàng tuần tới.
4. Đối soát 3 chiều (3-Way Matching): Đơn đặt hàng (Purchase Order) - Phiếu nhập kho (Goods Receipt Note) - Hóa đơn nhà cung cấp (Vendor Invoice).',
    '["Tuyệt đối không tạo đơn đặt hàng mới cho các sản phẩm có trạng thái Blocked hoặc Cancel", "Đơn mua hàng vượt ngân sách chi nhánh phải có phê duyệt của Giám đốc Chuỗi cung ứng (Supply Chain Director)", "Khi nhập kho mua hàng phải kiểm tra kỹ hạn sử dụng: Date còn lại phải đạt tối thiểu 70% tổng thời hạn sử dụng", "Mọi chênh lệch giữa số lượng đặt và số lượng thực nhận phải được ghi nhận rõ ràng trên biên bản nghiệm thu"]'::jsonb,
    '["Bước 1: Kiểm tra báo cáo cảnh báo thiếu hàng (Min/Max Stock Alert) trên hệ thống Quickapp", "Bước 2: Khởi tạo Đơn mua hàng dự thảo (Draft PO) với các mặt hàng có trạng thái Active", "Bước 3: Gửi phê duyệt PO tới cấp quản lý phụ trách chuỗi cung ứng", "Bước 4: Gửi đơn hàng chính thức cho Nhà cung cấp và cập nhật ngày giao hàng dự kiến (ETA)", "Bước 5: Tiếp nhận hàng tại kho, kiểm tra quy cách, date và bấm Hoàn tất nhập kho để cộng tồn kho"]'::jsonb
);

-- NGHIỆP VỤ 6: TỰ ĐỘNG HÓA ĐỒNG BỘ DỮ LIỆU GOOGLE SHEETS & SAO LƯU HỆ THỐNG
INSERT INTO public.context_memory (topic, domain_knowledge, system_rules, workflow_steps)
VALUES (
    'Annam Gourmet - Tự Động Hóa Đồng Bộ Master Data & Sao Lưu Dữ Liệu',
    'Kiến trúc đồng bộ dữ liệu và sao lưu tự động tại Annam Gourmet Distribution System:
1. Cơ chế đồng bộ hai chiều (Bi-directional Sync):
- Nguồn dữ liệu chủ (Master Spreadsheet ID): Lưu trữ trên Google Sheets đám mây với hơn 50.000 dòng sản phẩm tại Sheet Query result (hoặc Export), kết hợp các sheet cấu hình StoreConfigs, Config_Warehouse, discountConfig, BOM_Config, AutomateConfig.
- Bộ nhớ đệm trình duyệt (Local Product Cache): Hệ thống nạp dữ liệu vào IndexedDB và RAM của trình duyệt, giúp tra cứu sản phẩm tức thì (< 2ms) mà không tạo tải nghẽn lên Google API.
2. Tối ưu hóa dung lượng:
Hệ thống chỉ đọc tối đa 48 cột dữ liệu cần thiết (từ Cột A đến Cột AU - Purchasing Status), tự động bỏ qua các cột trống thừa (cột 49 đến 64) để tăng tốc độ tải gấp 3.5 lần.
3. Tự động sao lưu và bảo vệ hệ thống:
- Lịch sử hóa đơn bán lẻ được ghi nhận tuần tự vào sheet InvoiceLog.
- Lịch sử chứng từ kho được lưu vào sheet WarehouseLog.
- Phân quyền nghiêm ngặt: Chỉ tài khoản Admin / Developer mới có quyền can thiệp CSDL Master Data hoặc đổi Spreadsheet ID.',
    '["Khi có bảng giá mới hoặc điều chỉnh danh mục hàng hóa, nhân viên bấm nút Đồng bộ Master Data để làm mới cache", "Không được chỉnh sửa tên tiêu đề các cột chuẩn đã cấu hình trong sheet Config_ColumnMapping", "Dữ liệu hóa đơn và chứng từ kho sau khi ghi nhận sẽ có cơ chế khóa dòng (lock row) để tránh ghi đè đồng thời", "Tài khoản nhân viên bán hàng chỉ có quyền đọc dữ liệu sản phẩm, không có quyền xóa chứng từ đã phát hành"]'::jsonb,
    '["Bước 1: Ứng dụng tự động kiểm tra tính sẵn sàng của dữ liệu khi khởi động", "Bước 2: Gọi ngầm hàm getAllDataForCache() từ Google Apps Script", "Bước 3: Tải và nén dữ liệu vào IndexedDB của trình duyệt", "Bước 4: Cập nhật chỉ số tại Hub Dashboard (Ví dụ: 54,969 Sản phẩm đã sẵn sàng)", "Bước 5: Khi cần cập nhật nóng, người dùng nhấn nút Đồng bộ Master Data trên giao diện"]'::jsonb
);

-- 4. Kiểm tra lại dữ liệu sau khi nạp
SELECT id, topic, jsonb_array_length(system_rules) as rules_count, jsonb_array_length(workflow_steps) as steps_count, created_at 
FROM public.context_memory 
WHERE topic LIKE 'Annam Gourmet%'
ORDER BY id ASC;
