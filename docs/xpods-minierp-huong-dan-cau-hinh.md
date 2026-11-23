# Hướng dẫn cấu hình xPods-miniERP

Tài liệu này hướng dẫn cấu hình Google Apps Script, cơ sở dữ liệu Google
Sheets riêng cho từng doanh nghiệp, kích hoạt dùng thử và đóng gói ứng dụng
Windows.

## 1. Tổng quan hoạt động

- Mỗi chủ doanh nghiệp đăng nhập và ủy quyền tài khoản Google của mình.
- xPods-miniERP tạo một Google Sheet trống trong Drive của chủ doanh nghiệp,
  khởi tạo cấu trúc ERP mặc định và không sao chép dữ liệu từ CSDL cũ.
- Tài khoản chạy Apps Script cần quyền **Editor** trên Sheet mới để ứng dụng
  đọc và ghi dữ liệu. Nhân viên tiếp tục đăng nhập ERP như hiện tại, không cần
  tự ủy quyền Google hoặc tạo Sheet riêng.
- Tài khoản khởi tạo là `admin` / `admin` và `users` / `123456`. Cả hai phải
  đổi mật khẩu ở lần đăng nhập đầu tiên; API ERP bị khóa cho tới khi đổi mật
  khẩu thành công.
- Ở chế độ tenant, WebID mới được cấp một key dùng thử 30 ngày. Key dùng thử
  gắn với WebID của trình duyệt đó; xóa dữ liệu trình duyệt có thể tạo WebID
  mới và đủ điều kiện dùng thử riêng.

## 2. Chuẩn bị cấu hình

Trước khi đóng gói, cần có:

1. Một dự án Google Apps Script được triển khai dưới dạng Web App.
2. Tài khoản chạy Web App có quyền truy cập Google Sheets và được phép gửi yêu
   cầu đến `www.xpods.vn`.
3. OAuth Client loại **Desktop app** trên Google Cloud cho chức năng tạo Sheet
   trong Drive của chủ doanh nghiệp.
4. Email tài khoản Google sở hữu/chạy Apps Script.

Trong Google Cloud, cấu hình màn hình đồng ý OAuth phù hợp với các tài khoản
doanh nghiệp. Ứng dụng yêu cầu các phạm vi `openid`, `email` và `drive.file`.
Nếu ứng dụng OAuth đang ở trạng thái **Testing**, thêm email chủ doanh nghiệp
vào danh sách người dùng kiểm thử.

## 3. Cấu hình tenant và tạo CSDL mới

### 3.1 Cấu hình bản phát hành

Ba giá trị dưới đây là cấu hình triển khai chung của nhà phát hành, không phải
cấu hình riêng của khách hàng. Chúng được đưa vào bộ cài khi build; người dùng
cài ứng dụng không cần mở hoặc chỉnh sửa JSON:

- URL chính xác của Web App xPods-miniERP đã triển khai.
- Google OAuth Client ID loại Desktop app.
- Email tài khoản chạy Apps Script; ứng dụng hiển thị rõ tài khoản này trước
  khi chia sẻ quyền Editor trên Sheet mới.

Khi phát hành, đặt các biến môi trường build tương ứng như hướng dẫn tại mục 5.
Trong môi trường phát triển, `desktop/app-config.json` vẫn có thể dùng để chạy
ứng dụng cục bộ.

### 3.2 Cấu hình Apps Script

Trong Apps Script, mở **Project Settings → Script properties** và thêm:

| Tên thuộc tính | Giá trị |
| --- | --- |
| `QUICKAPP_GOOGLE_OAUTH_CLIENT_ID` | Cùng Desktop OAuth Client ID đã dùng để build installer |

Các tên `QUICKAPP_*` là khóa cấu hình nội bộ được giữ để tương thích, không
phải tên sản phẩm.

### 3.3 Khởi tạo Registry và bật chế độ tenant

Triển khai Web App với tài khoản runtime hiện tại. Trong Apps Script Editor,
chạy các hàm bằng đúng tài khoản đó:

1. Chạy `setupQuickappTenantOnboarding()` để tạo registry tenant riêng tư.
2. Chạy `enableQuickappTenantMode()` để chuyển ERP sang sử dụng các Sheet
   tenant đã đăng ký. Không có dự phòng đọc/ghi vào workbook cũ khi bật chế độ
   này.
3. Chạy `initializeQuickappActivationStorage()` một lần để tạo nơi lưu trạng
   thái kích hoạt và cấp các quyền cần thiết.

Trước khi cho người dùng sử dụng, triển khai lại Web App với mã nguồn mới.
Registry tenant và dữ liệu kích hoạt chỉ nên được giới hạn cho quản trị viên
đáng tin cậy.

## 4. Cấu hình kích hoạt và dùng thử

Ở chế độ tenant, ứng dụng tự cấp key `XPM-TRIAL-...` 30 ngày cho WebID mới;
người dùng không cần nhập key trả phí để bắt đầu dùng thử. Khi trial hết hạn,
cần nhập key hợp lệ do `xpods.vn` cấp. Có thể cần chủ sở hữu Apps Script cấp
quyền gửi yêu cầu ra ngoài trước lần xác thực đầu tiên.

Ở chế độ workbook đơn cũ, người dùng nhập key do `xpods.vn` cấp. Hàm
`initializeQuickappActivationStorage()` tạo tab `App_Activations` trong
workbook cũ, sau tab `FoodSafetyLog`, và có thể chuyển các bản ghi kích hoạt
cũ khi được cấu hình.

Tab `App_Activations` lưu đầy đủ key sản phẩm. Bảo vệ tab khỏi chỉnh sửa không
ẩn giá trị key khỏi người có quyền xem workbook; hãy giới hạn quyền truy cập
workbook hoặc tenant registry.

## 5. Đóng gói ứng dụng Windows

Trên máy Windows có Node.js, nhà phát hành đặt các giá trị cấu hình triển khai
rồi chạy từ thư mục dự án. Người dùng cài ứng dụng không cần điền các giá trị
này:

```powershell
npm install
$env:XPODS_MINIERP_WEB_APP_URL = "https://script.google.com/macros/s/DEPLOYMENT_ID/exec"
$env:XPODS_MINIERP_GOOGLE_OAUTH_CLIENT_ID = "DESKTOP_OAUTH_CLIENT_ID"
$env:XPODS_MINIERP_BACKEND_OWNER_EMAIL = "tai-khoan-chay-apps-script@example.com"
npm run dist:windows
```

Lệnh kiểm tra cấu hình trước khi build và báo rõ biến còn thiếu hoặc sai định
dạng. Cấu hình được đóng gói vào installer, sau đó tệp tạm được xóa.
Installer `xPods-miniERP-Setup-<phiên-bản>.exe` được tạo trong thư mục `release/`.

Để chạy bản desktop trong môi trường phát triển, đặt biến môi trường
`QUICKAPP_WEB_APP_URL` thành URL Web App rồi chạy:

```powershell
npm run desktop
```

Biến môi trường này được ưu tiên hơn `webAppUrl` trong file cấu hình. Có thể
dùng thêm `QUICKAPP_GOOGLE_OAUTH_CLIENT_ID` và
`QUICKAPP_BACKEND_OWNER_EMAIL` khi phát triển cục bộ. Các khóa nội bộ
`QUICKAPP_*` được giữ nguyên để tương thích.

## 6. Quy trình người dùng lần đầu

1. Chủ doanh nghiệp cài và mở xPods-miniERP; wizard cấu hình tiếng Việt tự
   hiện nếu máy chưa có hồ sơ doanh nghiệp.
2. Chọn **Kết nối Google và tạo CSDL**. Ứng dụng mở trang Google an toàn để
   xác thực, tự nhận Gmail đã xác minh và không yêu cầu nhập cấu hình.
3. Wizard hiển thị email tài khoản vận hành sẽ nhận quyền Editor, rồi tạo
   Sheet mới trong Drive chủ doanh nghiệp và khởi tạo cấu trúc ERP trống.
4. Đăng nhập bằng `admin` / `admin` hoặc `users` / `123456`, sau đó đổi mật
   khẩu theo yêu cầu.
5. Tài khoản `users` được gán vào chi nhánh đầu tiên đã cấu hình; nếu chưa có
   chi nhánh, quản trị viên cần gán chi nhánh sau.
6. Nhân viên sử dụng tài khoản ERP như hiện tại; toàn doanh nghiệp dùng chung
   Sheet của doanh nghiệp.

## 7. Khắc phục sự cố cơ bản

- **Không tạo được Sheet:** dùng nút thử lại trong wizard; kiểm tra quyền Drive
  và Script Properties phía nhà phát hành. Thao tác thử lại tiếp tục Sheet đang
  tạo để tránh tạo bản sao.
- **Apps Script không ghi được vào Sheet:** xác nhận tài khoản runtime có
  quyền Editor trên Sheet của doanh nghiệp.
- **Không kích hoạt được key:** kiểm tra kết nối Internet, quyền gửi yêu cầu
  ngoài của Apps Script và trạng thái key tại `xpods.vn`.
- **Ứng dụng báo bộ cài thiếu cấu hình:** liên hệ nhà phát hành để nhận installer
  mới; người dùng không cần tự sửa JSON.
- **Ứng dụng không mở đúng Web App:** nhà phát hành kiểm tra URL `/exec` đã
  đóng gói rồi build lại installer.
- **Người dùng gặp yêu cầu đổi mật khẩu:** đây là bắt buộc ở lần đăng nhập đầu
  tiên; các thao tác ERP chỉ được mở sau khi đổi mật khẩu thành công.
