# Nhật ký điều chuyển tồn kho Festive

**Ngày:** 2026-11-07  
**Trạng thái:** Đã duyệt để triển khai  
**Phạm vi:** Số dư tồn kho và nhật ký tăng/giảm tồn cho kho Festive

## Mục tiêu

- Loại bỏ số tồn mặc định/ngẫu nhiên trong giao diện Festive và Movement.
- Chỉ hiển thị và dùng tồn lấy từ ledger của kho Festive được cấp quyền.
- Cho phép tạo Movement Journal nhập hoặc xuất ngay trong phân hệ Festive.
- Lưu giao dịch qua vòng đời chứng từ kho hiện hữu, không tạo nguồn tồn/song song.
- Giữ nguyên phân quyền kho và hỗ trợ các bản dịch VI/EN/FR.
- Để giai đoạn tích hợp kho thường trong “Quản Lý Kho & Vận Hành” cho công việc tiếp theo.

## Nguồn dữ liệu và luồng ghi

`FestiveWarehouseLog` là nguồn số dư duy nhất của kho Festive. Movement Journal tái sử dụng `WarehouseVouchers`, `WarehouseVoucherLines`, `WarehouseVoucherOperations`, audit và API ghi ledger hiện có. Phiếu nhập ghi tăng, phiếu xuất ghi giảm; chỉ tồn tại sau khi thao tác ghi sổ hoàn tất. Cơ chế idempotency, phục hồi ghi dở, phân quyền và định tuyến theo kho Festive tiếp tục do backend chứng từ quản lý.

Không cho phép chế độ Festive dùng dữ liệu demo/offline hoặc báo thành công nếu máy chủ chưa xác nhận. Không thay đổi cách xuất CSV Movement cho quy trình Dynamics 365 của kho thường trong giai đoạn này, ngoài việc bỏ số tồn ngẫu nhiên.

## Đọc và sử dụng tồn

- Các màn hình đặt/giữ hàng lấy số dư từ `getFestiveInventoryData` theo đúng kho người dùng được phép truy cập.
- Mặt hàng không có dòng ledger có tồn bằng 0; cache master sản phẩm chỉ cung cấp mã, tên, đơn vị và giá, không cung cấp tồn.
- Đang tải hoặc lỗi đọc kho là trạng thái chưa xác định, không được biểu diễn bằng tồn 0 giả hoặc số mặc định; thao tác giữ/khấu trừ phải bị chặn cho đến khi dữ liệu tải thành công.
- Sau khi một phiếu được ghi sổ, làm mới dữ liệu tồn từ máy chủ thay vì tự trừ/cộng trên trình duyệt.

## Giao diện

Thêm điểm vào “Movement Journal” trong kho Festive, cho phép chọn nghiệp vụ tăng tồn (nhập) hoặc giảm tồn (xuất), rồi mở biểu mẫu chứng từ tương ứng với ngữ cảnh Festive và kho đang chọn. Giữ các luồng phiếu nhập/xuất hiện hữu. Giao diện mới và trạng thái đang tải/lỗi phải dùng khóa dịch hiện có theo quy ước VI/EN/FR.

## Bảo mật và lỗi

Backend tiếp tục là nguồn kiểm soát quyền: người dùng chỉ đọc/ghi các kho Festive ánh xạ từ nhánh được cấp quyền. Lỗi thiếu ledger, lỗi quyền, lỗi kết nối và kết quả chưa xác định phải được hiển thị rõ; không được chuyển sang mock data hoặc thành công giả.

## Ngoài phạm vi

- Chưa thay đổi luồng Movement/CSV cho kho thường trong “Quản Lý Kho & Vận Hành”.
- Không tạo bảng số dư rời hoặc ledger mới.
- Không thay đổi PO, SO, báo cáo nghiệp vụ khác hoặc cấu hình phân quyền.

## Kiểm thử

- Không còn mặc định tồn 100/350 hoặc số tồn ngẫu nhiên ở các giao diện liên quan.
- Tồn không có trong ledger là 0; cache có trường `stock` không được ghi đè ledger.
- Trạng thái chưa tải/lỗi không cho phép xác nhận đủ tồn.
- Journal mở được phiếu nhập/xuất Festive cho đúng kho đã chọn và dùng API chứng từ hiện hữu.
- Chế độ Festive không hiển thị thành công giả khi mất backend.
- Các bộ kiểm thử giao diện Festive, Movement, chứng từ kho và i18n tiếp tục đạt.
