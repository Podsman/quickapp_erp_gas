# Hướng dẫn cài đặt & sử dụng xPods-miniERP Desktop (3 chế độ kết nối)

Ứng dụng **xPods-miniERP** được đóng gói thành bộ cài Windows duy nhất (`xPods-miniERP-Setup-<version>.exe`). Ở lần mở đầu tiên, màn hình **Onboarding Wizard** cho phép bạn chọn **1 trong 3 phương thức lưu trữ dữ liệu** tùy theo nhu cầu và ngân sách:

| Tùy chọn | Chi phí hạ tầng | Phù hợp với | Yêu cầu điền khi Onboarding |
| --- | --- | --- | --- |
| **1. ⚡ Trực tiếp Supabase** | **0đ server** | Cửa hàng / công ty muốn nhiều máy dùng chung DB PostgreSQL nhanh, không thuê Render/VPS | Chuỗi kết nối **Session pooler (cổng 5432)** của Supabase |
| **2. 📊 Google Sheets** | **0đ hạ tầng** | Doanh nghiệp đang quen Google Sheets / Google Apps Script | URL Web App Apps Script (`/exec`) *(+ OAuth nếu dùng multi-tenant)* |
| **3. ☁️ Cloud API Server** | Phí server (VPS / Cloud Run / Render) | Bán thương mại SaaS nhiều khách hàng, phân quyền RBAC chặt chẽ | Địa chỉ URL Cloud API Server (`https://...`) |

> Có thể bấm `Ctrl+Shift+O` bất kỳ lúc nào (hoặc vào menu **Hệ thống → Thiết lập kết nối / Đổi chế độ**) để mở lại màn hình Onboarding.

---

## Tùy chọn 1: Trực tiếp Supabase PostgreSQL (Khuyên dùng 0đ server)

1. Tạo project tại [Supabase](https://supabase.com/) (nên chọn region **Singapore**).
2. Bấm **Connect** → chọn tab **Direct** → chọn Method là **Session pooler** (cổng **5432**) → copy chuỗi URI và thay `[YOUR-PASSWORD]` bằng mật khẩu database.
3. Mở app `xPods-miniERP`, chọn **⚡ Trực tiếp Supabase**, dán chuỗi URI rồi bấm **Kiểm tra Supabase** (app tự động khởi tạo schema [001_init.sql](file:///c:/Users/Admin/Documents/xPods-mini-erp/server/migrations/001_init.sql)).
4. **Máy đầu tiên**: chọn **Tạo doanh nghiệp mới**, điền thông tin công ty (có nút **Tra cứu MST**), chi nhánh/kho đầu tiên, tài khoản Admin, mã mời máy trạm (tùy chọn), rồi lưu lại **Mã doanh nghiệp (`XPM-XXXXXX`)**.
5. **Máy thứ 2..N (POS / Kho / Kế toán)**: mở app, chọn **⚡ Trực tiếp Supabase**, dán cùng chuỗi Session pooler 5432, chọn **Tham gia doanh nghiệp đã có**, nhập **Mã doanh nghiệp** hoặc **Email công ty** (+ mã mời nếu có) → dùng chung dữ liệu ngay.

*(Chuỗi kết nối Supabase được mã hóa bằng Windows DPAPI tại `%APPDATA%\xPods-miniERP\supabase-secret.enc`, không lưu dạng chữ rõ).*

---

## Tùy chọn 2: Google Sheets / Apps Script

1. Triển khai dự án Apps Script dưới dạng Web App (`Execute as: Me`) để lấy link `/exec`.
2. Trên app `xPods-miniERP`, chọn **📊 Google Sheets**, dán URL `/exec`, bấm **Kiểm tra URL** → **Lưu & Mở Google Sheets ERP**.
3. Nếu dùng chế độ **Multi-Tenant Google Drive** (mỗi doanh nghiệp tự tạo 1 Google Sheet riêng trong Drive), mở phần **Cấu hình Multi-Tenant Google Drive (tùy chọn)** để điền thêm **Google OAuth Client ID (Desktop app)** và **Email tài khoản vận hành Apps Script**.

---

## Tùy chọn 3: Cloud API Server + Supabase PostgreSQL

Phù hợp khi bạn muốn tách hoàn toàn chuỗi kết nối Database khỏi máy trạm của nhân viên.

### Triển khai Cloud API Server
- Chạy cục bộ / VPS / Docker bằng [server/Dockerfile](file:///c:/Users/Admin/Documents/xPods-mini-erp/server/Dockerfile) hoặc deploy lên Render / Railway / Google Cloud Run.
- Cấu hình các biến môi trường theo [server/.env.example](file:///c:/Users/Admin/Documents/xPods-mini-erp/server/.env.example):
  - `DATABASE_URL`: Chuỗi **Session pooler (cổng 5432)** của Supabase.
  - `CLOUD_MASTER_KEY`: Chuỗi ngẫu nhiên ít nhất 32 ký tự.
  - `GAS_WORKER_POOL_SIZE`: Nên đặt `1` nếu chạy trên gói 512 MB RAM (như Render Starter/Free), hoặc `2`–`4` trên VPS >= 2 GB RAM.
- Mở `<URL-Server>/api/health` thấy `{"ok":true,"mode":"cloud","dbConnected":true}` là hoàn tất.

### Kết nối từ App Desktop
- Trên app `xPods-miniERP`, chọn **☁️ Cloud API Server**, nhập địa chỉ server (`https://...`), rồi thực hiện **Tạo doanh nghiệp mới** (máy 1) hoặc **Tham gia doanh nghiệp đã có** (máy 2..N).

---

## Đóng gói bộ cài đặt Windows (`.exe`)

Từ thư mục gốc dự án:

```powershell
npm install

# (Tùy chọn) Tải sẵn các thư viện JS/CSS CDN vào app để chạy ổn định không phụ thuộc CDN
npm run fetch:vendor

# Đóng gói thành 1 file cài đặt Windows duy nhất trong thư mục release/
npm run dist:windows
```

Nếu muốn đóng gói sẵn giá trị mặc định (tùy chọn, người dùng vẫn đổi được trong Onboarding):
```powershell
$env:XPODS_MINIERP_DEFAULT_MODE = "supabase_direct" # hoặc google_sheets / cloud_api
$env:XPODS_MINIERP_CLOUD_API_URL = "https://api.congty.vn"
npm run dist:windows
```
