# Quickapp — Web Layout Baseline & Revert Standard (Chuẩn Layout Web Cũ)

> **Mục đích:** Tài liệu đóng gói toàn bộ đặc tả giao diện Web hiện tại (Typography/Font, Layout, Hệ thống màu sắc, Dark/Light/High-Contrast Theme, Breakpoints, Z-Index Layering) trước khi phát triển giao diện Mobile độc lập. Dùng làm tài liệu chuẩn để kiểm tra đối chiếu và **revert layout** nếu quá trình làm Mobile gây xung đột CSS hoặc sai lệch giao diện Web.

---

## 1. Thông Tin Đóng Gói & Lệnh Revert Nhanh (Git Baseline)

- **Git Commit chuẩn trước khi đóng gói:** `79e8fd0f661c3ed78bbfd08649763d13d7d8f2f7` (`2026-11-17 00:38:14 +0700` — `fix: EN/FR SVG flags and Today tasks dark mode background`)
- **Branch:** `main`
- **Cơ chế đóng gói:** File này được commit ngay sau baseline trên để làm mốc tham chiếu cố định trong lịch sử Git.

### Lệnh khôi phục (Revert) nếu giao diện Web bị sai lệch

```bash
# 1. Xem diff các file CSS / Layout / View so với mốc chuẩn
git diff 79e8fd0f661c3ed78bbfd08649763d13d7d8f2f7 -- index.html css_*.html layout_*.html view_*.html

# 2. Khôi phục riêng lẻ từng file giao diện Web về đúng chuẩn
git checkout 79e8fd0f661c3ed78bbfd08649763d13d7d8f2f7 -- index.html css_base.html css_components.html css_retail_pos.html css_warehouse.html css_activation.html css_ai_assistant.html css_print.html layout_sidebar.html

# 3. Khôi phục toàn bộ các view chính của Web
git checkout 79e8fd0f661c3ed78bbfd08649763d13d7d8f2f7 -- view_auth.html view_activation.html view_dashboard_hub.html view_festive_warehouse.html view_pos.html view_retail_pos.html view_movement.html view_expiry_control.html
```

---

## 2. Danh Sách File Giao Diện & Thứ Tự Nạp (`index.html`)

Toàn bộ giao diện được nạp qua Google Apps Script `include()` / `lazyInclude()` trong [index.html](file:///c:/Users/Admin/Documents/Quickapp/index.html) theo đúng thứ tự ưu tiên cascade sau:

### 2.1. CSS/Font ngoài và utility bundle trong `<head>`
| Thành phần | Nguồn | Ghi chú |
|---|---|---|
| Tailwind CSS | Biên dịch bằng Tailwind/PostCSS trong `npm run build:gas`, nạp qua partial `css_tailwind` | Utility classes toàn hệ thống; không dùng CDN runtime |
| Font Awesome 6.0.0 | `https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.0.0/css/all.min.css` | Icon set chuẩn |
| Google Fonts — `Inter` | `https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap` | Font chính toàn app |
| Viewport Meta | `width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no` | Khóa zoom trình duyệt |

### 2.2. Thứ tự nạp Modular CSS
1. [css_base.html](file:///c:/Users/Admin/Documents/Quickapp/css_base.html) (`3,511` dòng) — Biến `:root`, typography, scrollbar, Dark/Light/High-Contrast mode, Dashboard Hub & Curved Tongue Sidebar, Dynamic Island, Login, Bảng/Input chính.
2. [css_components.html](file:///c:/Users/Admin/Documents/Quickapp/css_components.html) (`2,851` dòng) — Nút bấm, bảng, modal overlay & z-index hierarchy, RBAC permission modal, sticky `thead`, mobile `@media (max-width: 768px)` legacy overrides.
3. [css_print.html](file:///c:/Users/Admin/Documents/Quickapp/css_print.html) (`224` dòng) — In hóa đơn nhiệt K80 & `@media print`.
4. [css_warehouse.html](file:///c:/Users/Admin/Documents/Quickapp/css_warehouse.html) (`855` dòng) — Timeline Dashboard (Zigzag & Split), Warehouse modals, mobile `@media (max-width: 768px)` fixes.
5. [css_retail_pos.html](file:///c:/Users/Admin/Documents/Quickapp/css_retail_pos.html) (`2,453` dòng) — Giao diện Retail POS toàn màn hình (`#retailPosLayer`), tắt AI Assistant trên Retail POS (`body.in-retail-pos`).
6. [css_ai_assistant.html](file:///c:/Users/Admin/Documents/Quickapp/css_ai_assistant.html) (`1,189` dòng) — Trợ lý AI (`#agAiLauncher`, `#agAiPanel`), theme Đen/Vàng Gold (`--ag-ai-*`).
7. [css_activation.html](file:///c:/Users/Admin/Documents/Quickapp/css_activation.html) (`550` dòng) — Màn hình cấp phép & kích hoạt bản quyền (`#activationLayer`).

### 2.3. Thứ tự nạp Layout & Primary Views trong `<body>`
- **Root `<body>` classes:** `flex flex-col h-screen overflow-hidden bg-[#f1f5f9] text-slate-800 font-sans subpixel-antialiased`
- **Layout Partials:**
  1. [layout_mobile.html](file:///c:/Users/Admin/Documents/Quickapp/layout_mobile.html) (`334` dòng) — `#mobile-app-view` (`md:hidden`) và `#assistiveMenu`
  2. [layout_sidebar.html](file:///c:/Users/Admin/Documents/Quickapp/layout_sidebar.html) (`6` dòng) — Stub ẩn (`display: none !important`) giữ ID `#restoreSidebarBtn` & `.right-sidebar` để tương thích JS cũ
- **Primary Workspace Views:**
  1. `view_auth.html` (`#loginLayer`)
  2. `view_activation.html` (`#activationLayer`) + `modal_activation_admin.html`
  3. `view_dashboard_hub.html` (`#homeModal` — legacy modal)
  4. `view_festive_warehouse.html` (`#festiveWarehouseWorkspace`)
  5. `view_pos.html` (`#posMainWorkspace` + `#dataStatus`)
  6. `view_retail_pos.html` (`#retailPosLayer`)
  7. `view_movement.html` (`#movementMainWorkspace`)
  8. `view_expiry_control.html` (`#expiryMainWorkspace`)

---

## 3. Hệ Thống Font Chữ (Typography)

### 3.1. Font Families
| Ngữ cảnh | Font Stack | Nguồn định nghĩa |
|---|---|---|
| **Global `body`** | `'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif` | `css_base.html` L27 |
| **Dashboard Hub (`#dashboardHubLayer`)** | `-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif` | `css_base.html` L162 |
| **Retail POS (`#retailPosLayer`)** | `'Inter', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif` | `css_retail_pos.html` L20 |
| **Activation (`#activationLayer`)** | `'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif` | `css_activation.html` L11 |
| **AI Assistant (`--ag-ai-font`)** | `'Inter', system-ui, ...` | `css_ai_assistant.html` |
| **Monospace — Retail POS / Thermal** | `'JetBrains Mono', Consolas, Monaco, monospace` & `'Courier New', Consolas, Monaco, monospace` | `css_retail_pos.html` L2173, L2448; `css_print.html` L13 |
| **Monospace — Activation & AI Code** | `ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace` | `css_activation.html` L420; `css_ai_assistant.html` L535 |
| **Monospace — xPods Branding** | `'Segoe UI', monospace` | `css_base.html` L2674 |

### 3.2. Font Rendering & Scale Chuẩn
- **Base `body`:**
  - `font-size: 14px;`
  - `-webkit-font-smoothing: subpixel-antialiased !important;`
  - `-moz-osx-font-smoothing: auto !important;`
  - `text-rendering: optimizeLegibility !important;`
- **Dashboard Hub Font Scale Booster (`css_base.html` L3472-3486):**
  - `.text-[10px]` bên trong `#dashboardHubLayer` được nâng lên `11.5px !important` (`line-height: 1.4`)
  - `.text-[9px]`, `.text-[9.5px]` được nâng lên `10.5px !important` (`line-height: 1.3`)
  - `.text-xs` được nâng lên `13px !important`
- **Các cỡ chữ đặc trưng:**
  - Greeting Hero (`hub`): `24px` (`p` mô tả: `13px`, `font-weight: 500`)
  - Tab link (`hub`): `13.5px` (`font-weight: 600` / active `700`)
  - Activation title: `22px` (`font-weight: 800`, `letter-spacing: -0.02em`)
  - Retail POS total display: `clamp(2.5rem, 3vw, 3.2rem)`
  - K80 Print receipt: `11px` base, header `14px`–`15px`, meta `9.5px`–`10.5px`

---

## 4. Hệ Thống Màu Sắc & Theme (Color Palette & Modes)

### 4.1. Cơ chế chuyển đổi Theme (`js_core.html` L809-857)
- **Mặc định (Dark Mode ở một số module cũ / Light Mode ở Hub & POS):**
  - `toggleTheme()` bật/tắt class `light-mode` trên `document.body`.
  - Các view mới (`view_pos.html`, `view_movement.html`, `view_expiry_control.html`) dùng selector `body:not(.light-mode) #<workspace>` và `.dark #<workspace>` cho chế độ tối (`#0b1120` nền, `#111827` header).
  - `body.high-contrast`: Kích hoạt chế độ siêu tương phản cho màn hình văn phòng (`#dashboardHubLayer` nền `#e2e8f0`, card viền `1.5px solid #64748b`, chữ `#0f172a`).

### 4.2. Biến `:root` toàn cục (`css_base.html` L4-24)
```css
:root {
    --bg-dark: #111827;      /* Nền chính tối */
    --bg-panel: #1f2937;     /* Nền panel/modal */
    --bg-input: #374151;     /* Nền input */
    --text-main: #f3f4f6;    /* Chữ chính */
    --text-muted: #9ca3af;   /* Chữ mờ */
    --border-color: #4b5563; /* Viền */
    --accent-color: #3b82f6; /* Màu nhấn (Xanh dương) */
    --ginger-peach: #ff9e80; /* Màu logo ngôi sao kim cương */
    --emerald: #10b981;
    --red: #ef4444;
    --gray: #9ca3af;
}
```

### 4.3. Bảng màu theo từng Phân hệ (Module Palettes)
| Phân hệ | Nền chính | Surface / Card / Header | Màu nhấn (Accent / Brand) | Chữ chính / Phụ |
|---|---|---|---|---|
| **Global `body`** | `#f1f5f9` (Slate-100) | — | `#3b82f6` / `#10b981` | `#0f172a` (Slate-900) |
| **Dashboard Hub** (`#dashboardHubLayer`) | `#f1f5f9` (High-contrast: `#e2e8f0`) | Sidebar: `linear-gradient(180deg, #047857 0%, #064e3b 100%)`; Card: `#ffffff`, border `#cbd5e1` | `#047857` (Emerald-700), active tab underline `#047857` | `#0f172a` / `#334155` / `#475569` |
| **POS / Movement / Expiry (Dark)** | `#0b1120` | Header: `#111827`, border `#1f2937`; Input/Box: `#1f2937`, border `#374151` | `#10b981` (Emerald-500), `#93c5fd` (`#totalAmount`) | `#e2e8f0` / `#f8fafc` / `#9ca3af` |
| **POS / Table (Light Mode)** | `#f1f5f9` / `#ffffff` | Footer: `#ffffff`, Footer box: `#f3f4f6`, Table `thead`: `#f8fafc` | `#1e3a8a` (`.table-price`), `#047857` | `#000000` / `#475569` |
| **Retail POS** (`#retailPosLayer`) | `#ffffff` | Topbar: `#000000` (`border-bottom: rgba(255,255,255,0.12)`) | `#000000` / `#10b981` | `#1e293b` (topbar: `#ffffff`) |
| **Activation** (`#activationLayer`) | `#f8fafc` | Topbar: `#ffffff`, border `#e2e8f0`; Icon box: `#ecfdf5`, border `#bbf7d0` | `#164e32` (Dark Forest Green) | `#0f172a` / `#64748b` |
| **AI Assistant** (`--ag-ai-*`) | `#0B0E14` | Surface: `#121722`, Card: `#1A2130`, Hover: `#222B3D` | Gold `#DDC89B` (Light `#F0E2C6`, Dark `#A3844C`), Green `#10B981` | `#F8FAFC` / `#94A3B8` |
| **Mobile App View** (`#mobile-app-view`) | `#f9fafb` (`bg-gray-50`) | Topbar: `#0f766e` (`bg-teal-700`), Bottom nav: `#ffffff` | `#0d9488` (`teal-600`), `#dc2626` (Grand total) | `#111827` / `#6b7280` |

---

## 5. Cấu Trúc Layout Web Chuẩn (Desktop Layout Architecture)

### 5.1. Dashboard Hub Fullscreen (`#dashboardHubLayer` & `.hub-canvas-fullscreen`)
- **Container:** `position: fixed; inset: 0; width: 100vw; height: 100vh; display: flex; flex-direction: row; overflow: hidden;`
- **Organic Curved Tongue Sidebar (`.hub-sidebar-wrapper` + `.hub-dynamic-sidebar`):**
  - Trạng thái thu gọn (resting): `width: 104px`, căn giữa dọc (`justify-content: center`), gồm 3 phần: `.hub-tongue-cap-top` (`height: 96px`), `.hub-tongue-body` (auto height, `gap: 11px`), `.hub-tongue-cap-bottom` (`height: 96px`).
  - Trạng thái mở rộng (`.expanded`): `width: 270px`, `transition: width 0.3s cubic-bezier(0.4, 0, 0.2, 1)`.
  - Nút sidebar (`.hub-tongue-btn`): `48px x 48px`, `border-radius: 15px`, `font-size: 19px`.
- **Main Body (`.hub-main-body`):**
  - `flex: 1 1 0%; min-width: 0; height: 100vh; overflow-y: auto; overflow-x: hidden;`
  - `padding: clamp(14px, 2vw, 24px) clamp(16px, 2.5vw, 38px);`
  - Top bar (`.hub-top-nav`): `display: flex; justify-content: space-between; flex-wrap: wrap; gap: 12px 16px; margin-bottom: 20px;`
  - Submodules grid (`.hub-submodules-grid`): Mặc định 5+ cột desktop, tự co xuống 4 cột (`<=1440px`), 3 cột (`<=1120px`).

### 5.2. Retail POS (`#retailPosLayer`)
- `position: fixed; inset: 0; width: 100vw; height: 100vh; display: none; flex-direction: column; overflow: hidden;`
- Top Transaction Bar (`.rpos-topbar`): `height: clamp(48px, 6vh, 56px); background: #000000; padding: 0 clamp(12px, 1.5vw, 24px);`

### 5.3. Workspace POS / Festive / Movement / Expiry
- `#posMainWorkspace`: Workspace B2B/B2C chính với top progress bar `#dataStatus` (`h-1 z-50`), header thanh tìm kiếm barcode + selector khu vực (`#locationSelect`), bảng dữ liệu cuộn độc lập, footer tổng tiền cố định.
- `#festiveWarehouseWorkspace`: `fixed inset-0 z-[100120] hidden overflow-y-auto bg-[#f8fafc]`, container `max-w-[1600px] mx-auto px-4 py-6 sm:px-8`.

### 5.4. Legacy Sidebar (`layout_sidebar.html`)
- Đã bị ẩn hoàn toàn bằng `style="display: none !important;" aria-hidden="true"`, chỉ giữ DOM `#restoreSidebarBtn` và `.right-sidebar`.

---

## 6. Danh Sách Responsive Breakpoints Hiện Có

| Breakpoint | File áp dụng | Hành vi hiện tại |
|---|---|---|
| `@media (max-width: 1440px)` | `css_base.html` L1854 | `.hub-submodules-grid` chuyển 4 cột |
| `@media (max-width: 1200px)` | `css_base.html` L1476, L1867 | Sidebar thu gọn còn `76px` (cap `72px`), khi `.expanded` chuyển sang `position: absolute; width: 270px; z-index: 100050` (overlay đè lên nội dung); `.hub-3col-grid` auto-fit; `.hub-hero-section` xếp dọc |
| `@media (max-width: 1120px)` | `css_base.html` L1860 | `.hub-submodules-grid` chuyển 3 cột |
| `@media (max-width: 1100px)` | `css_retail_pos.html` L2106 | Điều chỉnh layout Retail POS cho màn hình vừa/nhỏ |
| `@media (max-width: 1023px)` | `css_components.html` L2208 | `#deliveryModal .delivery-modal-grid` chia 2 hàng |
| `@media (max-width: 860px)` | `css_activation.html` L517 | Responsive layout màn hình Activation |
| `@media (max-width: 768px)` | `css_base.html` L1482, L1926, L2447; `css_components.html` L4, L1431; `css_warehouse.html` L747 | `.hub-canvas-fullscreen` xếp dọc, sidebar thành thanh ngang `height: 60px` (ẩn 2 cap cong), `.hub-main-body` cao `calc(100vh - 60px)`; ẩn `.xpods-credit`; `#homeModal`/`#settingsModal` full-screen; `.pb-safe-bottom`/`.pt-safe-top`; bảng cuộn ngang |
| `@media (max-width: 540px)` | `css_ai_assistant.html` L1170 | Responsive panel AI Assistant |
| `@media (max-width: 520px)` | `css_activation.html` L528 | Responsive mobile cho Activation |
| `md:hidden` (`< 768px` Tailwind) | `layout_mobile.html` L3 | Hiển thị `#mobile-app-view` (`z-[5000]`) |
| `@media print` | `css_print.html` L161; `css_components.html` L1186 | Ẩn toàn bộ UI web, chỉ in hóa đơn nhiệt K80 |

---

## 7. Hệ Thống Phân Tầng Z-Index (Stacking Context)

| Lớp / Thành phần | `z-index` | File nguồn |
|---|---|---|
| `#dataStatus` (Top load bar) | `50` | `view_pos.html` |
| `#retailPosLayer` | `995` | `css_retail_pos.html` |
| `#mobile-app-view` | `5000` | `layout_mobile.html` |
| `#loginLayer` | `9999` | `css_base.html` |
| `#assistiveMenu` | `10050` | `layout_mobile.html` |
| `#dashboardHubLayer` | `99990` | `css_base.html` |
| `.hub-sidebar-wrapper` / `.hub-dynamic-sidebar` / caps | `99999` – `100001` | `css_base.html` |
| `.modal-overlay` / `#hubModulePermissionsModal` | `100050` | `css_components.html` |
| `#festiveWarehouseWorkspace` | `100120` | `view_festive_warehouse.html` |
| Festive & Movement nested modals (`#festiveAnalyticsModal` -> `#festiveClauseEditModal`) | `100140` – `100250` | `css_components.html` |
| AI Assistant (`#agAiLauncher`, `#agAiPanel`) | `999999` | `css_ai_assistant.html` |
| `#activationLayer` | `2147483000` | `css_activation.html` |
| Global Toast / Critical Alert | `2147483647` | `css_base.html`, `css_components.html` |

---

## 8. Quy Tắc Cách Ly Khi Phát Triển Giao Diện Mobile Độc Lập

Để việc phát triển giao diện Mobile sắp tới **không gây xung đột CSS hay sai lệch layout Web Desktop**:

1. **Không sửa trực tiếp các file CSS Web chuẩn** (`css_base.html`, `css_components.html`, `css_retail_pos.html`, `css_warehouse.html`, `css_activation.html`, `css_print.html`) trừ khi có lỗi bug thực tế trên Desktop.
2. **Tạo module CSS riêng cho Mobile** (ví dụ `css_mobile.html`) và nạp ở cuối danh sách CSS trong `index.html`, hoặc bọc toàn bộ CSS mới dưới scope `#mobile-app-view` / `.mobile-shell` / `@media (max-width: 767px)`.
3. **Không thay đổi `:root` variables, `body` font-size (`14px`), `body` background (`#f1f5f9`), hoặc cơ chế `body.light-mode` / `body.high-contrast`**.
4. **Tuân thủ dải `z-index`:** Giao diện Mobile shell giữ trong khoảng `5000`–`10050` (hoặc tách hoàn toàn qua chế độ hiển thị riêng), không ghi đè `z-index` của `#activationLayer` (`2147483000`), `#dashboardHubLayer` (`99990`), hay hệ thống modal (`100050`–`100250`).
5. **Giữ nguyên các ID DOM cốt lõi** mà `js_core.html` và các `js_module_*.html` đang tham chiếu (`#posMainWorkspace`, `#dashboardHubLayer`, `#retailPosLayer`, `#mobile-app-view`, `#restoreSidebarBtn`, `.right-sidebar`).
