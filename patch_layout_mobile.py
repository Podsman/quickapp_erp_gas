# -*- coding: utf-8 -*-
import json

with open('layout_mobile.html', 'r', encoding='utf-8') as f:
    c = f.read()

replacements = [
    ('placeholder="Tìm tên hoặc mã..."', 'data-i18n-placeholder="tim_ten_hoac_ma_placeholder" placeholder="Tìm tên hoặc mã..."'),
    ('<p class="font-medium">Giỏ hàng trống</p>', '<p class="font-medium" data-i18n="gio_hang_trong_label">Giỏ hàng trống</p>'),
    ('<p class="text-xs mt-1">Bắt đầu bán hàng ngay!</p>', '<p class="text-xs mt-1" data-i18n="bat_dau_ban_hang_ngay">Bắt đầu bán hàng ngay!</p>'),
    ('<span id="mobCustomerName" class="font-bold text-gray-700 truncate max-w-[150px]">Khách\n                            lẻ</span>', '<span id="mobCustomerName" class="font-bold text-gray-700 truncate max-w-[150px]" data-i18n="khach_le">Khách lẻ</span>'),
    ('<span>Giá:</span>', '<span data-i18n="gia_colon">Giá:</span>'),
    ('<span class="text-xs text-gray-500">Tổng thanh toán</span>', '<span class="text-xs text-gray-500" data-i18n="tong_thanh_toan">Tổng thanh toán</span>'),
    ('<span>Thanh toán</span>', '<span data-i18n="thanh_toan_btn">Thanh toán</span>'),
    ('<i class="fa-solid fa-bars text-xl mb-1"></i> <span>Menu</span>', '<i class="fa-solid fa-bars text-xl mb-1"></i> <span data-i18n="menu_nav">Menu</span>'),
    ('<span>Lưu Sổ</span>', '<span data-i18n="luu_so">Lưu Sổ</span>'),
    ('<span>Cá nhân</span>', '<span data-i18n="ca_nhan">Cá nhân</span>'),
    ('<h3 class="text-gray-400 text-xs font-bold uppercase tracking-widest">Menu Chức Năng</h3>', '<h3 class="text-gray-400 text-xs font-bold uppercase tracking-widest" data-i18n="menu_chuc_nang">Menu Chức Năng</h3>'),
    ('<span class="text-[10px] text-gray-300 font-medium text-center">Quản Lý Kho</span>', '<span class="text-[10px] text-gray-300 font-medium text-center" data-i18n="quan_ly_kho_btn">Quản Lý Kho</span>'),
    ('<span class="text-[10px] text-gray-300 font-medium text-center">Tạm hoãn</span>', '<span class="text-[10px] text-gray-300 font-medium text-center" data-i18n="tam_hoan">Tạm hoãn</span>'),
    ('<span class="text-[10px] text-gray-300 font-medium text-center">Gọi đơn</span>', '<span class="text-[10px] text-gray-300 font-medium text-center" data-i18n="goi_don">Gọi đơn</span>'),
    ('<span class="text-[10px] text-gray-300 font-medium text-center">Cấu hình</span>', '<span class="text-[10px] text-gray-300 font-medium text-center" data-i18n="cau_hinh_btn">Cấu hình</span>'),
    ('<span class="text-[10px] text-gray-300 font-medium text-center">Lịch Sử</span>', '<span class="text-[10px] text-gray-300 font-medium text-center" data-i18n="lich_su_btn">Lịch Sử</span>'),
    ('<span class="text-[10px] text-gray-300 font-medium text-center">Sổ 3 Bước</span>', '<span class="text-[10px] text-gray-300 font-medium text-center" data-i18n="so_3_buoc">Sổ 3 Bước</span>'),
    ('<span class="text-[10px] text-gray-300 font-medium text-center">Biển Tên</span>', '<span class="text-[10px] text-gray-300 font-medium text-center" data-i18n="bien_ten">Biển Tên</span>'),
    ('<span class="text-[10px] text-gray-300 font-medium text-center">Giao Hàng</span>', '<span class="text-[10px] text-gray-300 font-medium text-center" data-i18n="giao_hang">Giao Hàng</span>'),
    ('<span class="text-[10px] text-gray-300 font-medium text-center">BG (PDF)</span>', '<span class="text-[10px] text-gray-300 font-medium text-center" data-i18n="bg_pdf">BG (PDF)</span>'),
    ('<span class="text-[10px] text-gray-300 font-medium text-center">BG (Excel)</span>', '<span class="text-[10px] text-gray-300 font-medium text-center" data-i18n="bg_excel">BG (Excel)</span>'),
    ('<span class="text-[10px] text-gray-300 font-medium text-center">Nhập Excel</span>', '<span class="text-[10px] text-gray-300 font-medium text-center" data-i18n="nhap_excel">Nhập Excel</span>'),
    ('<span class="text-[10px] text-gray-300 font-medium text-center">Đổi Vùng</span>', '<span class="text-[10px] text-gray-300 font-medium text-center" data-i18n="doi_vung">Đổi Vùng</span>'),
    ('<span class="text-[10px] text-gray-300 font-medium text-center">Sửa SL</span>', '<span class="text-[10px] text-gray-300 font-medium text-center" data-i18n="sua_sl">Sửa SL</span>'),
    ('<span class="text-[10px] text-gray-300 font-medium text-center">Cài Đặt</span>', '<span class="text-[10px] text-gray-300 font-medium text-center" data-i18n="cai_dat">Cài Đặt</span>'),
    ('Đóng Menu</span>', '<span data-i18n="dong_menu">Đóng Menu</span></span>'),
    ('<h3 class="font-bold text-lg">Quét Mã Vạch</h3>', '<h3 class="font-bold text-lg" data-i18n="quet_ma_vach_title">Quét Mã Vạch</h3>'),
    ('<span class="text-base">Chụp ảnh mã vạch</span>', '<span class="text-base" data-i18n="chup_anh_ma_vach">Chụp ảnh mã vạch</span>'),
    ('<p class="text-white/60 text-xs text-center">Nếu Camera không tự mở, hãy bấm nút trên để chụp</p>', '<p class="text-white/60 text-xs text-center" data-i18n="camera_huong_dan_chup">Nếu Camera không tự mở, hãy bấm nút trên để chụp</p>'),
    ('<h3 class="text-lg font-bold text-gray-800">Thông tin khách hàng</h3>', '<h3 class="text-lg font-bold text-gray-800" data-i18n="thong_tin_khach_hang">Thông tin khách hàng</h3>'),
    ('<p class="text-xs text-gray-500">Nhập SĐT hoặc tên để tích điểm</p>', '<p class="text-xs text-gray-500" data-i18n="nhap_sdt_hoac_ten_de_tich_diem">Nhập SĐT hoặc tên để tích điểm</p>'),
    ('placeholder="Nhập SĐT khách...">', 'data-i18n-placeholder="nhap_sdt_khach_placeholder" placeholder="Nhập SĐT khách...">'),
    ('>Hủy\n                </button>', ' data-i18n="huy">Hủy\n                </button>'),
    ('>Lưu lại\n                </button>', ' data-i18n="luu_lai">Lưu lại\n                </button>')
]

# Normalize line endings for replacement
for old, new in replacements:
    old_crlf = old.replace('\n', '\r\n')
    old_lf = old.replace('\r\n', '\n')
    if old in c:
        c = c.replace(old, new, 1)
    elif old_crlf in c:
        c = c.replace(old_crlf, new.replace('\n', '\r\n'), 1)
    elif old_lf in c:
        c = c.replace(old_lf, new.replace('\r\n', '\n'), 1)
    else:
        print("NOT FOUND:", ascii(old[:30]))

c = c.replace('class="py-3 rounded-xl bg-gray-100 text-gray-600 font-bold hover:bg-gray-200 transition-colors">', 'class="py-3 rounded-xl bg-gray-100 text-gray-600 font-bold hover:bg-gray-200 transition-colors" data-i18n="huy">')
c = c.replace('class="py-3 rounded-xl bg-teal-600 text-white font-bold hover:bg-teal-700 shadow-lg active:scale-95 transition-all">', 'class="py-3 rounded-xl bg-teal-600 text-white font-bold hover:bg-teal-700 shadow-lg active:scale-95 transition-all" data-i18n="luu_lai">')

with open('layout_mobile.html', 'w', encoding='utf-8') as f:
    f.write(c)

print("Applied layout_mobile.html replacements successfully.")
