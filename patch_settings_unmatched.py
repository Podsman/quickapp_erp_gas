# -*- coding: utf-8 -*-
import json, re

with open('js_module_settings.html', 'r', encoding='utf-8') as f:
    c = f.read()

# 1. Hệ thống sẽ cập nhật...
pat1 = r'`Hệ thống sẽ cập nhật <b>\$\{tempExcelData\.length\}</b> dòng dữ liệu mới\.<br><br>⚠️ <b>LƯU Ý QUAN TRỌNG:</b><br>- Dữ liệu cũ trong sheet \'Query\' sẽ bị thay thế\.<br>- Quá trình này sẽ chạy ngầm cho đến khi hoàn tất\.`'
repl1 = "((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('he_thong_se_cap_nhat_dong_du_lieu_moi', { count: tempExcelData.length }) : `Hệ thống sẽ cập nhật <b>${tempExcelData.length}</b> dòng dữ liệu mới.<br><br>⚠️ <b>LƯU Ý QUAN TRỌNG:</b><br>- Dữ liệu cũ trong sheet 'Query' sẽ bị thay thế.<br>- Quá trình này sẽ chạy ngầm cho đến khi hoàn tất.`)"
c, n1 = re.subn(pat1, repl1, c)

# 2. File Excel có...
pat2 = r'`File Excel có \$\{tempExcelData\.length\} dòng\.\\n\\nDữ liệu cũ trong hệ thống sẽ bị thay thế hoàn toàn\.\\nBạn có chắc chắn muốn cập nhật không\?`'
repl2 = "((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('file_excel_co_n_dong_xac_nhan_cap_nhat', { count: tempExcelData.length }) : `File Excel có ${tempExcelData.length} dòng.\\n\\nDữ liệu cũ trong hệ thống sẽ bị thay thế hoàn toàn.\\nBạn có chắc chắn muốn cập nhật không?`)"
c, n2 = re.subn(pat2, repl2, c)

# 3. Bạn có chắc chắn muốn ngắt kết nối CSDL ngoài...
pat3 = r'"Bạn có chắc chắn muốn ngắt kết nối CSDL ngoài và <b>khôi phục về bảng tính mặc định</b> của hệ thống không\?"'
repl3 = "((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('xac_nhan_ngat_ket_noi_csdl_ngoai') : 'Bạn có chắc chắn muốn ngắt kết nối CSDL ngoài và <b>khôi phục về bảng tính mặc định</b> của hệ thống không?')"
c, n3 = re.subn(pat3, repl3, c)

# 4. Không tìm thấy dữ liệu (Server trả về null)
pat4 = r'showToast\("Không tìm thấy dữ liệu \(Server trả về null\)", "warning"\)'
repl4 = "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('khong_tim_thay_du_lieu_server_null') : 'Không tìm thấy dữ liệu (Server trả về null)', 'warning')"
c, n4 = re.subn(pat4, repl4, c)

# 5. Vui lòng nhập Mã Chi Nhánh (Dept Code)!
pat5 = r'showToast\("Vui lòng nhập Mã Chi Nhánh \(Dept Code\)!", "error"\)'
repl5 = "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('vui_long_nhap_ma_chi_nhanh') : 'Vui lòng nhập Mã Chi Nhánh (Dept Code)!', 'error')"
c, n5 = re.subn(pat5, repl5, c)

# 6. Bạn có chắc chắn muốn xóa chi nhánh / kho [${b.name}] (${b.code}) khỏi hệ thống và Google Sheets?
pat6 = r'confirm\(`Bạn có chắc chắn muốn xóa chi nhánh \/ kho \[\$\{b\.name\}\] \(\$\{b\.code\}\) khỏi hệ thống và Google Sheets\?\`\)'
repl6 = "confirm((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('xac_nhan_xoa_chi_nhanh', { name: b.name, code: b.code }) : `Bạn có chắc chắn muốn xóa chi nhánh / kho [${b.name}] (${b.code}) khỏi hệ thống và Google Sheets?`)"
c, n6 = re.subn(pat6, repl6, c)

# 7. Bạn có chắc chắn muốn xóa từ khóa [${key}] khỏi từ điển không?
pat7 = r'`Bạn có chắc chắn muốn xóa từ khóa \[\$\{key\}\] khỏi từ điển không\?`'
repl7 = "((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('xac_nhan_xoa_tu_khoa_tu_dien', { key: key }) : `Bạn có chắc chắn muốn xóa từ khóa [${key}] khỏi từ điển không?`)"
c, n7 = re.subn(pat7, repl7, c)

print(f"Substitutions: n1={n1}, n2={n2}, n3={n3}, n4={n4}, n5={n5}, n6={n6}, n7={n7}")

with open('js_module_settings.html', 'w', encoding='utf-8') as f:
    f.write(c)

print("Settings unmatched patched successfully.")

