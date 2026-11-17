# Hoàn thiện layout mobile cho các phân hệ ERP

## Mục tiêu

Hoàn thiện trải nghiệm mobile cho toàn bộ các phân hệ và chức năng con hiện có, bao gồm Nhân sự & Phân quyền, Bán hàng, Mua hàng, Giảm giá/Khuyến mãi, Kho chung, Kho Festive, Lounge Bakery, Cấu hình hệ thống và POS. Không thay đổi giao diện web desktop.

Mobile phải duy trì luồng riêng qua `layout_mobile.html`, tái sử dụng nghiệp vụ, dữ liệu và kiểm tra quyền hiện có; không tạo bản sao backend hoặc quy tắc phân quyền riêng cho mobile.

## Kiến trúc đã chọn

- Dùng `#mobileShellLayer` và bộ điều hướng hiện có làm khung mobile.
- Dùng `HUB_MODULES_CONFIG` làm danh mục chuẩn cho module và chức năng con, tránh duy trì một danh sách mobile rời rạc không đồng bộ.
- Bổ sung các màn hình/route mobile còn thiếu trong `js_module_mobile.html` và markup trong `layout_mobile.html`; giữ CSS mới trong `css_mobile.html`, chỉ áp dụng trong luồng mobile.
- Dùng lại các hàm nghiệp vụ hiện có sau khi xác thực quyền. Các workflow cần chức năng nghiệp vụ đầy đủ có thể gọi lại modal/workspace hiện hữu, nhưng phải mở theo kích thước, cuộn, nhập liệu và điều hướng phù hợp mobile; không được giả lập dữ liệu hoặc thay hành động thật bằng màn hình giới thiệu.
- Không sửa CSS/layout desktop hoặc thay đổi hành vi desktop. Nếu phát sinh yêu cầu thay đổi module dùng chung, phải cô lập bằng điều kiện mobile và kiểm thử hồi quy desktop.

## Kết quả rà soát ban đầu

### Danh mục Hub

Cấu hình Hub hiện có 8 module chính và 86 thẻ chức năng con. Lưới ERP mobile dùng chung đã dựng thẻ từ `HUB_MODULES_CONFIG`, nhưng thao tác ở phần lớn thẻ đi qua `handleSubModuleClick` để mở modal/workspace nghiệp vụ hiện có. Vì vậy, có điều hướng mobile cơ bản nhưng chưa thể xem mọi luồng là một workflow mobile hoàn chỉnh.

| Module | Số mục | Phạm vi cần rà soát/hoàn thiện |
|---|---:|---|
| Bán hàng | 19 | Có tab và màn hình chi tiết riêng, nhưng nhiều mục chỉ hiển thị phần giới thiệu rồi mở modal cũ. `consignment` có trong cấu hình nhưng thiếu thẻ và tab chi tiết trong layout Bán hàng mobile. |
| Nhân sự & Phân quyền | 6 | Đã có màn hình mobile riêng; xác minh đủ luồng danh sách, ca làm, chấm công, KPI, quyền và đổi mật khẩu; giữ các thao tác thật và phân quyền. |
| Mua hàng | 7 | Hiện đi qua lưới ERP chung; hoàn thiện các luồng PO, Min/Max, nhà cung cấp, báo giá, nhập kho, công nợ và lịch nhận hàng trên mobile. |
| Kho & Vận hành | 16 | Có tab Kho với 8 lối tắt và các workspace riêng Movement/HSD/Festive; đối chiếu đủ 16 mục cấu hình và bảo đảm điều hướng quay lại mobile nhất quán. |
| Tài chính & Kế toán | 6 | Hiện đi qua lưới ERP chung; kiểm tra bố cục và thao tác cho sổ quỹ, phiếu thu/chi, đối soát ca, sao kê và báo cáo ngày. |
| Báo cáo & Phân tích | 17 | Hiện đi qua lưới ERP chung; kiểm tra bộ lọc, bảng, biểu đồ và xuất báo cáo trên màn hình nhỏ. |
| Khuyến mãi & Voucher | 6 | Hiện đi qua lưới ERP chung; hoàn thiện các luồng bảng giá, voucher, tích điểm, flash sale, combo và ROI. |
| Quản trị hệ thống | 9 | Đã có tab Cấu hình và CSS mobile cho một số màn hình; xác minh đủ phân quyền, license, cài đặt, ánh xạ cột, cửa hàng/kho, khóa POS, đồng bộ, backup và audit log. |

Các ID của 86 mục được lấy từ cấu hình hiện hữu thay vì tạo danh sách thứ hai. Các kiểm tra bao phủ phải đối chiếu tự động danh mục cấu hình với các route mobile để phát hiện mục bị thiếu khi danh mục thay đổi.

### Luồng độc lập ngoài 8 module Hub

- **POS bán lẻ:** có tab POS và luồng Retail POS riêng; kiểm tra điều hướng, phân quyền và giao diện cảm ứng ở kích thước điện thoại.
- **Kho Festive/Hamper:** đã có điểm vào từ trang chủ/tab Kho nhưng mở workspace hiện hữu; kiểm tra bố cục mobile, thao tác con và đường quay về shell.
- **Lounge Bakery:** chưa thấy điểm vào từ shell mobile hoặc renderer mobile tương ứng; cần bổ sung route mobile và rà soát các chức năng con trong module Lounge.
- **Kho chung, Movement và Kiểm soát HSD:** có một phần lối tắt mobile; kiểm tra đường vào, cách hiển thị workspace/modal và khả năng quay về.

### Giới hạn hiện có cần xử lý

CSS mobile hiện đã có quy tắc được giới hạn bởi `body.mobile-flow-active` cho modal mua hàng, kho, kế toán, báo cáo, khuyến mãi, cài đặt và bán hàng. Các quy tắc này là điểm khởi đầu responsive, không thay thế cho việc kiểm thử thực tế từng chức năng con. Không coi một card hoặc một modal mở thành công là tiêu chí đủ để xác nhận workflow mobile.

## Luồng tương tác

1. Người dùng vào module từ shell mobile.
2. Mobile dựng danh mục từ cấu hình module chuẩn, hiển thị trạng thái khóa và không bỏ qua `isSubmoduleUnlockedForUser`/`handleSubModuleClick`.
3. Chọn chức năng sẽ mở màn hình mobile riêng hoặc workflow nghiệp vụ hiện có với CSS/tương tác mobile đã kiểm chứng.
4. Khi mở modal/workspace toàn màn hình, nút quay về mobile phải hoạt động và không để lại trạng thái Hub/shell sai.
5. Tác vụ dùng cùng hàm nghiệp vụ, xác thực, tải dữ liệu và thông báo lỗi hiện tại. Lỗi tải/lưu phải được hiển thị theo cơ chế chuẩn, không thay bằng nội dung thành công giả.

## Phạm vi triển khai theo nhóm

1. Đối chiếu 86 thẻ Hub và các luồng độc lập với route/renderer hiện hữu; bổ sung kiểm tra tự động ngăn thiếu card.
2. Hoàn thiện các lỗ hổng điều hướng trước: Bán hàng `consignment`, POS bán lẻ, Kho Festive và Lounge Bakery.
3. Hoàn thiện trải nghiệm mobile cho Mua hàng, Khuyến mãi, Kho chung, Kế toán, Báo cáo và Cấu hình hệ thống; xác minh lại Nhân sự/Bán hàng để không tạo trùng màn hình.
4. Kiểm thử phân quyền, điều hướng, trạng thái rỗng/lỗi và các thao tác đọc/ghi tiêu biểu cho từng module; kiểm thử hồi quy desktop.

## Ngoài phạm vi

- Thay đổi nghiệp vụ/backend, schema, API hoặc quy tắc quyền chỉ để phục vụ mobile.
- Thiết kế lại web desktop, thay đổi CSS dùng chung không được giới hạn trong luồng mobile.
- Nhân bản dữ liệu hoặc xây dựng một backend mobile riêng.

## Tiêu chí nghiệm thu

- Mỗi card trong 8 module và mỗi luồng độc lập đã rà soát đều có route mobile hợp lệ, kiểm tra quyền và hành động nghiệp vụ thật; không có card dẫn tới nội dung giả hoặc route không tồn tại.
- Tất cả chức năng con sử dụng được ở viewport mobile: không mất hành động chính, có vùng cuộn phù hợp, không bị che bởi thanh điều hướng/nút quay về; bảng rộng có cách xem ngang có chủ đích.
- Có thể vào và quay về shell sau khi mở các module/modal/workspace, không để trạng thái mobile bị kẹt.
- Tài khoản không đủ quyền không thể mở chức năng bị khóa từ route mobile.
- CSS/layout web desktop không bị thay đổi; kiểm thử hồi quy và kiểm tra selector xác nhận thay đổi mới chỉ có hiệu lực trong luồng mobile.
- Build GAS và các test UI liên quan hoàn tất thành công.

## Kiểm thử

- Thêm kiểm tra tự động so sánh module/card IDs trong `HUB_MODULES_CONFIG` với bao phủ route mobile, bao gồm card `consignment` và các module độc lập.
- Dùng các bài kiểm thử UI hiện có cho sales, purchase/vendor, warehouse/Festive, settings, retail POS và Lounge; bổ sung kiểm thử mobile tập trung cho các luồng/route được sửa.
- Kiểm tra CSS mobile mới được scope bởi `body.mobile-flow-active` hoặc vùng shell mobile.
- Chạy build bundle GAS và các test desktop phù hợp để xác nhận không phá luồng web.
