# Hướng dẫn triển khai xPods-miniERP Desktop Cloud (Supabase PostgreSQL, không Google Sheets)

Tài liệu này hướng dẫn cài đặt **Cloud API Server** kết nối **Supabase PostgreSQL**, đóng gói **1 bộ cài đặt Desktop Windows (`.exe`)**, và thiết lập lần đầu trên nhiều máy tính thông qua **Onboarding Wizard**.

---

## 1. Kiến trúc tổng quan

- **App Desktop (`xPods-miniERP-Setup-<version>.exe`)**: Đóng gói toàn bộ giao diện ERP (`dist-desktop/renderer/`) và trình hướng dẫn **Onboarding Wizard** (`desktop/onboarding.html`). Không phụ thuộc Google Sheets hay Google Apps Script.
- **Cloud API Server (`server/index.cjs`)**: Chạy toàn bộ nghiệp vụ ERP (`*.gs`) trên Node.js Worker Thread với phân quyền RBAC tập trung, khóa đồng thời (`pg_advisory_lock`), mã hóa AES-256-GCM cho bí mật cấu hình (mật khẩu HĐĐT, POS PIN, 2FA TOTP) và xuất hợp đồng/sao lưu.
- **Supabase PostgreSQL**: Lưu dữ liệu toàn bộ doanh nghiệp (`erp_tenants`, `erp_sheets`, `erp_properties`, `erp_cache`, `erp_files`, `erp_backups`) để nhiều máy POS, Kho, Kế toán truy cập chung theo thời gian thực.

---

## 2. Chuẩn bị cơ sở dữ liệu Supabase

1. Tạo một project mới trên [Supabase](https://supabase.com/).
2. Vào **Project Settings → Database → Connection string** và lấy chuỗi **Session Pooler** hoặc **Transaction Pooler** (`postgresql://postgres.<ref>:<password>@...pooler.supabase.com:6543/postgres`).
3. *(Tùy chọn)* Bạn có thể chạy trước file SQL [server/migrations/001_init.sql](file:///c:/Users/Admin/Documents/xPods-mini-erp/server/migrations/001_init.sql) trong Supabase **SQL Editor**, hoặc để Cloud API Server tự động khởi tạo bảng khi khởi động lần đầu.

---

## 3. Chạy hoặc Deploy Cloud API Server

### Chạy thử cục bộ (Local / VPS)

```powershell
npm install
copy server\.env.example .env
# Mở .env điền DATABASE_URL (Supabase) và CLOUD_MASTER_KEY (chuỗi bí mật >= 32 ký tự)
npm run server
```

Kiểm tra server hoạt động bằng cách mở trình duyệt hoặc gọi `GET http://127.0.0.1:8080/api/health` → trả về `{"ok":true,"mode":"cloud","dbConnected":true}`.

### Deploy bằng Docker (Cloud Run / Railway / Render / VPS)

Dự án đã có sẵn [server/Dockerfile](file:///c:/Users/Admin/Documents/xPods-mini-erp/server/Dockerfile):

```bash
docker build -f server/Dockerfile -t xpods-minierp-cloud .
docker run -d -p 8080:8080 \
  -e DATABASE_URL="postgresql://postgres.<ref>:<password>@...pooler.supabase.com:6543/postgres" \
  -e CLOUD_MASTER_KEY="chuoi-bi-mat-it-nhat-32-ky-tu" \
  --name xpods-cloud xpods-minierp-cloud
```

---

## 4. Đóng gói App Desktop thành 1 file `.exe`

Trên máy Windows build:

```powershell
npm install

# (Tùy chọn) Tải sẵn các thư viện JS/CSS CDN về nội bộ app:
npm run fetch:vendor

# (Tùy chọn) Điền sẵn địa chỉ Cloud API Server mặc định cho người dùng cuối,
# hoặc bỏ qua bước này để người dùng tự nhập địa chỉ Cloud trong màn hình Onboarding:
$env:XPODS_MINIERP_CLOUD_API_URL = "https://erp-api.congty.vn"

# Biên dịch giao diện và đóng gói file cài đặt NSIS Windows:
npm run dist:windows
```

Bộ cài đầu ra nằm tại `release/xPods-miniERP-Setup-<version>.exe`.

---

## 5. Hướng dẫn Onboarding nhiều máy dùng chung

### Máy đầu tiên (Quản trị viên — Tạo doanh nghiệp mới)

1. Cài đặt và mở `xPods-miniERP`. Ứng dụng tự mở màn hình **Onboarding Wizard**.
2. **Bước 1**: Nhập **Địa chỉ Cloud API Server** (nếu chưa điền sẵn lúc build) → bấm **Kiểm tra kết nối** → chọn **Thiết lập doanh nghiệp mới**.
3. **Bước 2**: Nhập **Mã số thuế** (có nút **Tra cứu MST** tự điền Tên & Địa chỉ), **Email quản lý doanh nghiệp**, chế độ kế toán (`TT200`/`TT133`), thuế suất GTGT và năm tài chính.
4. **Bước 3**: Khai báo **Chi nhánh & Kho hàng đầu tiên** (`Dept`, `Warehouse`, `Site`, khu vực giá `HN`/`HCM`).
5. **Bước 4**: Tạo **Tài khoản Admin & Mật khẩu**, đặt **Mã mời máy trạm (Join Code)** (tùy chọn), nhập **License Key `xpods.vn`** (hoặc bỏ trống để tự kích hoạt dùng thử 30 ngày), chọn **Mở sổ mới từ 0** (tự khởi tạo 14 TK TT200, VAT chuyển kỳ và Snapshot đầu tiên).
6. **Bước 5**: Lưu lại **Mã doanh nghiệp (`XPM-XXXXXX`)** và **Email doanh nghiệp** hiển thị trên màn hình hoàn tất → bấm **Vào hệ thống xPods-miniERP** để đăng nhập.
7. Vào mục **Quản lý nhân sự** tạo tài khoản cho thu ngân, thủ kho, kế toán.

### Máy thứ 2, 3, ... (POS / Kho / Kế toán — Tham gia doanh nghiệp đã có)

1. Cài đặt và mở `xPods-miniERP` trên máy trạm.
2. **Bước 1**: Nhập **Địa chỉ Cloud API Server** → chọn **Tham gia doanh nghiệp đã có**.
3. **Bước 2**: Nhập **Mã doanh nghiệp (`XPM-...`)** hoặc **Email doanh nghiệp** + **Mã mời máy trạm** (nếu có) → bấm **Kết nối doanh nghiệp** → bấm **Vào hệ thống xPods-miniERP**.
4. Đăng nhập bằng tài khoản nhân viên do Quản trị viên đã cấp; mọi dữ liệu tồn kho, đơn hàng, hóa đơn, báo cáo đều dùng chung trực tiếp trên Cloud PostgreSQL.

> **Mẹo:** Bất cứ lúc nào cần đổi máy chủ Cloud hoặc chuyển sang doanh nghiệp khác, có thể bấm **"Cấu hình Cloud / Đổi doanh nghiệp"** ngay ở màn hình đăng nhập hoặc nhấn tổ hợp phím `Ctrl+Shift+O`.
