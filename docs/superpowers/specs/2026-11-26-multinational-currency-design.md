# Thiết kế tiền tệ đa quốc gia và tỷ giá thống nhất

## Mục tiêu

Hoàn thiện catalog tiền tệ và tỷ giá theo quốc gia doanh nghiệp đã cấu hình; dùng cùng một quy ước, định dạng và dữ liệu tỷ giá trong các chức năng ERP có số tiền. Không làm thay đổi số liệu đã ghi nhận khi tỷ giá mới được đồng bộ. Việc cấu hình quốc gia không được xem là bằng chứng hệ thống đã tuân thủ luật thuế địa phương.

## Hiện trạng đã xác nhận

- `modal_settings.html` đã có cấu hình quốc gia, đồng tiền hạch toán, nguồn tỷ giá, tùy chọn đồng bộ và bảng Currency Catalog.
- `js_module_settings.html` giữ danh sách tiền VN mẫu trong client; nút “Cập nhật tỷ giá ngay” trong modal hiện chỉ hiển thị thông báo.
- `tax_backend.gs` có API đọc/lưu catalog. Catalog VN mặc định chứa tỷ giá tĩnh; các quốc gia khác trả danh sách trống cho đến khi được cấu hình.
- `Config_System` lưu quốc gia và các cấu hình tiền tệ qua `code.gs`. Hệ thống hiện chưa có nguồn tỷ giá tập trung hoặc bộ định dạng tiền tệ chung được áp dụng toàn ERP.
- VN là bộ hồ sơ thuế/kế toán có sẵn; hồ sơ của quốc gia khác đang chờ cấu hình.

## Thiết kế đã chọn

### 1. Nguồn cấu hình chuẩn

- Quốc gia pháp nhân trong `Config_System` là nguồn chuẩn; không suy ra quốc gia từ IP, locale hay vị trí máy của nhân viên.
- Catalog dùng mã ISO 4217 làm khóa tiền tệ; lưu tên, trạng thái, đồng tiền chức năng, nguồn tỷ giá và metadata tỷ giá (ngày hiệu lực, thời điểm lấy, thời điểm cập nhật, nguồn).
- Tỷ giá được biểu diễn thống nhất là số đơn vị đồng tiền chức năng cho một đơn vị đồng tiền giao dịch. Đồng tiền chức năng luôn có tỷ giá 1.
- Đồng tiền chức năng được gợi ý theo quốc gia cấu hình, nhưng phải được quản trị viên xác nhận. Quốc gia không xác định hoặc chưa có cấu hình không được tự gán một đồng tiền giả định.
- Ký hiệu và số chữ số thập phân lấy theo dữ liệu tiền tệ chuẩn của nền tảng khi có thể; mã ISO vẫn phải hiển thị để phân biệt ký hiệu trùng nhau.

### 2. Cập nhật tỷ giá

- Giao diện cập nhật thủ công và lịch tự động dùng chung một thao tác backend có kiểm tra quyền.
- Nhà cung cấp tỷ giá được chọn theo cấu hình quốc gia; adapter phải chuẩn hóa dữ liệu theo quy ước tỷ giá ở trên và trả nguồn, ngày hiệu lực, thời điểm lấy.
- Không lưu một phản hồi lỗi, dữ liệu sai cấu trúc, tỷ giá không dương hoặc dữ liệu không thuộc đúng tiền chức năng như thể đó là tỷ giá mới. Báo lỗi cho người dùng và giữ nguyên tỷ giá hợp lệ trước đó, đồng thời biểu thị dữ liệu đã cũ.
- Không ghi cứng tỷ giá mẫu thành “mới nhất”. Tỷ giá thủ công phải được phân biệt với tỷ giá lấy từ nguồn.
- Đồng bộ được thiết kế để chạy an toàn khi lặp lại; lỗi ở một mã tiền không được làm mất các tỷ giá hợp lệ khác.

### 3. Giao dịch và tính nhất quán

- Mỗi nghiệp vụ đa tiền tệ lưu riêng mã tiền và số tiền gốc; tỷ giá và số tiền quy đổi tại thời điểm ghi nhận phải được lưu cùng giao dịch/chứng từ để có thể kiểm toán.
- Bản nháp có thể lấy tỷ giá mới nhất trước khi ghi sổ. Chứng từ đã ghi nhận không bị tính lại khi catalog được cập nhật.
- Các phép quy đổi đi qua một helper/hợp đồng chung, có kiểm soát làm tròn theo số chữ số của tiền tệ đích. Không thay nhãn hoặc ký hiệu nếu chưa chuyển đổi giá trị.
- Hiển thị số tiền dùng một formatter chung nhận mã tiền và locale theo cấu hình giao diện; định dạng không được thay đổi giá trị lưu trữ.

### 4. Rà soát và triển khai theo nhóm

Tạo danh mục đối chiếu mã nguồn và kiểm thử cho từng luồng có tiền, tối thiểu:

1. Cấu hình doanh nghiệp, sản phẩm, giá vốn/giá bán, vùng bảng giá và nhập/xuất dữ liệu.
2. Báo giá, hợp đồng, bán hàng, giao hàng và công nợ khách hàng.
3. Mua hàng, báo giá nhà cung cấp, đơn mua, nhận hàng và công nợ nhà cung cấp.
4. POS, giao dịch thu/chi, tiền mặt/ngân hàng và giao ca.
5. Kế toán, sổ cái, định giá tồn kho, báo cáo, hóa đơn và biểu mẫu in/xuất.

Thực hiện lần lượt: nền tảng/catalog/tỷ giá; các nghiệp vụ bán hàng và mua hàng; POS và thu chi; kế toán, báo cáo, hóa đơn/in ấn; cuối cùng chạy kiểm tra hồi quy toàn bộ danh mục. Không tự chuyển đổi hoặc ghi đè các cột tiền lịch sử nếu chưa có kế hoạch migration, bản sao lưu, đối soát và bằng chứng không làm đổi tổng sổ.

### 5. Thuế và quy định quốc gia

- Chỉ hồ sơ thuế/kế toán được kiểm chứng mới được đánh dấu sẵn sàng sử dụng.
- Với quốc gia chưa có hồ sơ, hệ thống giữ trạng thái chờ cấu hình và hiển thị rõ cảnh báo; không áp dụng mặc định VN hoặc tuyên bố tuân thủ.
- Thay đổi tỷ giá không được làm thay đổi thuế suất, mã tài khoản hay quy tắc thuế. Các quy tắc này có vòng đời, nguồn pháp lý và kiểm duyệt riêng.

## Phạm vi giai đoạn đầu

- Hoàn thiện catalog và lưu metadata tỷ giá tập trung theo quốc gia.
- Bổ sung luồng backend cập nhật tỷ giá có adapter nguồn cấu hình được, kiểm tra dữ liệu, trạng thái lần cập nhật gần nhất và thông báo lỗi rõ ràng.
- Nối nút cập nhật ngay và tùy chọn đồng bộ tự động vào cùng luồng; chỉ bật lịch khi nguồn hợp lệ và cấu hình đồng bộ đã được lưu.
- Chuẩn hóa gợi ý đồng tiền theo quốc gia pháp nhân và trạng thái chờ cấu hình.
- Định nghĩa helper chuẩn cho định dạng/chuyển đổi tiền, rồi tích hợp từng nhóm nghiệp vụ theo kế hoạch ở trên.
- Không thêm bộ luật thuế mới cho quốc gia chưa được xác minh trong giai đoạn này.

## Kiểm thử và tiêu chí nghiệm thu

- Kiểm tra catalog phân tách theo quốc gia, mã tiền trùng, đồng tiền chức năng duy nhất, tỷ giá chức năng bằng 1 và dữ liệu thiếu/sai.
- Kiểm tra đồng bộ thành công, phản hồi không hợp lệ, lỗi nguồn, dữ liệu cũ, retry và cập nhật lặp lại; lỗi không được ghi đè tỷ giá tốt gần nhất.
- Kiểm tra locale, ký hiệu, số chữ số thập phân, chuyển đổi hai chiều và làm tròn; số tiền lưu trữ không bị formatter thay đổi.
- Kiểm tra giao dịch mới/draft dùng đúng tỷ giá; giao dịch đã ghi nhận vẫn giữ nguyên giá trị, tỷ giá và currency snapshot sau khi đồng bộ.
- Đối chiếu từng nhóm module với danh mục dữ liệu tiền; các giao dịch đa tiền tệ phải hiển thị được tiền gốc và tiền chức năng một cách phân biệt.
- Kiểm tra VN tiếp tục dùng hồ sơ hiện hữu; quốc gia chưa xác minh vẫn có cảnh báo và không bị seed quy tắc thuế VN.
- Chạy test hồi quy hiện hữu liên quan localization, mua hàng, bán hàng, POS, kế toán, báo cáo và build GAS/cloud/desktop phù hợp trước khi hoàn tất.
