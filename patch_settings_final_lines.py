# -*- coding: utf-8 -*-
import json

with open('js_module_settings.html', 'r', encoding='utf-8') as f:
    c = f.read()

reps = [
    ('return showToast("Giỏ hàng trống!", "error");', "return showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('gio_hang_trong') : 'Giỏ hàng trống!', 'error');"),
    ('showToast("Lỗi lưu: " + res.error, "error");', "showToast(((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('loi_luu_prefix') : 'Lỗi lưu: ') + res.error, 'error');"),
    ('showError("Lỗi hệ thống: " + (err.message || err));', "showError(((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('loi_he_thong_prefix') : 'Lỗi hệ thống: ') + (err.message || err));"),
    ('showToast("Lỗi kết nối: " + err, "error");', "showToast(((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('loi_ket_noi_prefix') : 'Lỗi kết nối: ') + err, 'error');"),
    ('.withFailureHandler(err => showToast("Lỗi: " + err, "error"))', ".withFailureHandler(err => showToast(((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('loi_prefix') : 'Lỗi: ') + err, 'error'))"),
    ('showToast("Lỗi lưu: " + err, "error");', "showToast(((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('loi_luu_prefix') : 'Lỗi lưu: ') + err, 'error');"),
    ('alert: (msg, title = "Thông báo", type = "info") => {', "alert: (msg, title = ((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('thong_bao') : 'Thông báo'), type = 'info') => {"),
    ('confirm: (msg, onYes, title = "Xác nhận", type = "warning") => {', "confirm: (msg, onYes, title = ((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('xac_nhan') : 'Xác nhận'), type = 'warning') => {"),
    ('alert("Lỗi tải dữ liệu: " + err);', "alert(((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('loi_tai_du_lieu_prefix') : 'Lỗi tải dữ liệu: ') + err);")
]

for old, new in reps:
    if old in c:
        c = c.replace(old, new, 1)
    else:
        print("NOT FOUND:", ascii(old[:30]))

with open('js_module_settings.html', 'w', encoding='utf-8') as f:
    f.write(c)

with open('batch5_settings_keys.json', 'r', encoding='utf-8') as f:
    trans = json.load(f)

trans['loi_luu_prefix'] = {
    'vi': 'Lỗi lưu: ',
    'en': 'Save error: ',
    'fr': 'Erreur d\'enregistrement : '
}
trans['loi_he_thong_prefix'] = {
    'vi': 'Lỗi hệ thống: ',
    'en': 'System error: ',
    'fr': 'Erreur système : '
}
trans['loi_ket_noi_prefix'] = {
    'vi': 'Lỗi kết nối: ',
    'en': 'Connection error: ',
    'fr': 'Erreur de connexion : '
}
trans['thong_bao'] = {
    'vi': 'Thông báo',
    'en': 'Notice',
    'fr': 'Notification'
}
trans['xac_nhan'] = {
    'vi': 'Xác nhận',
    'en': 'Confirmation',
    'fr': 'Confirmation'
}
trans['loi_tai_du_lieu_prefix'] = {
    'vi': 'Lỗi tải dữ liệu: ',
    'en': 'Data load error: ',
    'fr': 'Erreur de chargement des données : '
}

with open('batch5_settings_keys.json', 'w', encoding='utf-8') as f:
    json.dump(trans, f, ensure_ascii=False, indent=2)

print("Settings final lines patched successfully.")

