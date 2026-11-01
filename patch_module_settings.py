# -*- coding: utf-8 -*-
import json, re

with open('js_module_settings.html', 'r', encoding='utf-8') as f:
    content = f.read()

# 1. Patch the placeholder
old_ph = 'placeholder="Tìm trong kết quả tải về..."'
new_ph = 'data-i18n-placeholder="tim_trong_ket_qua_tai_ve_placeholder" placeholder="Tìm trong kết quả tải về..."'
if old_ph in content:
    content = content.replace(old_ph, new_ph, 1)
    print("Patched histSearchInput placeholder")

translations = {
    "tim_trong_ket_qua_tai_ve_placeholder": {
        "vi": "Tìm trong kết quả tải về...",
        "en": "Search within downloaded results...",
        "fr": "Rechercher dans les résultats téléchargés..."
    },
    "phai_co_it_nhat_1_mo_hinh_nganh_hang_kich_hoat": {
        "vi": "Phải có ít nhất 1 mô hình ngành hàng được kích hoạt!",
        "en": "At least 1 industry profile must be activated!",
        "fr": "Au moins 1 profil industriel doit être activé !"
    },
    "da_cap_nhat_trang_thai_mo_hinh_nganh_hang_erp": {
        "vi": "✓ Đã cập nhật trạng thái mô hình ngành hàng ERP!",
        "en": "✓ Updated ERP industry profile status!",
        "fr": "✓ Statut du modèle d'industrie ERP mis à jour !"
    },
    "da_chon_profile_nganh_san_xuat_chinh": {
        "vi": "✓ Đã chọn Profile [{name}] làm ngành sản xuất chính!",
        "en": "✓ Selected Profile [{name}] as primary production sector!",
        "fr": "✓ Profil [{name}] sélectionné comme secteur de production principal !"
    },
    "dang_kich_hoat_chuyen_doi_tt99": {
        "vi": "Đang kích hoạt quy trình chuyển đổi số dư sang Thông tư 99/2025/TT-BTC (Điều 29)...",
        "en": "Activating balance conversion process to Circular 99/2025/TT-BTC (Article 29)...",
        "fr": "Activation de la conversion de solde vers la circulaire 99/2025/TT-BTC (Article 29)..."
    },
    "hoan_tat_anh_xa_tt99": {
        "vi": "✓ Hoàn tất đối soát và tự động ánh xạ 100% hệ thống tài khoản sang Thông tư 99/2025/TT-BTC!",
        "en": "✓ Completed reconciliation and auto-mapped 100% chart of accounts to Circular 99/2025/TT-BTC!",
        "fr": "✓ Rapprochement terminé et mappage automatique à 100% vers la circulaire 99/2025/TT-BTC !"
    },
    "da_luu_vao_bang_config_system_thanh_cong": {
        "vi": "Đã lưu vào bảng Config_System thành công!",
        "en": "Successfully saved to Config_System table!",
        "fr": "Enregistré avec succès dans la table Config_System !"
    },
    "da_luu_toan_bo_cau_hinh_erp_dynamic_thanh_cong": {
        "vi": "✓ Đã lưu toàn bộ cấu hình hệ thống ERP Dynamic thành công!",
        "en": "✓ Saved all ERP Dynamic system settings successfully!",
        "fr": "✓ Toutes les configurations ERP Dynamic enregistrées avec succès !"
    },
    "man_hinh_quan_tri_chi_danh_cho_admin": {
        "vi": "🔒 Màn hình Quản trị & Cài đặt hệ thống chỉ dành cho Quản trị viên (Admin)!",
        "en": "🔒 Administration & System Settings screen is restricted to Administrators (Admin)!",
        "fr": "🔒 Écran Administration et Paramètres réservé aux administrateurs (Admin) !"
    },
    "da_luu_cau_hinh_tro_ly_ai_brain_rag": {
        "vi": "✓ Đã lưu cấu hình Phân hệ Trợ lý AI & Brain RAG thành công!",
        "en": "✓ Saved AI Assistant & Brain RAG configuration successfully!",
        "fr": "✓ Configuration de l'assistant IA et Brain RAG enregistrée avec succès !"
    },
    "da_kich_hoat_khoa_pos_nhan_vien": {
        "vi": "Đã kích hoạt chế độ khóa toàn bộ chức năng POS cho nhân viên!",
        "en": "Activated full POS lock mode for employees!",
        "fr": "Mode de verrouillage complet du POS activé pour les employés !"
    },
    "da_chuyen_sang_phan_quyen_linh_hoat_pos": {
        "vi": "Đã chuyển sang chế độ phân quyền linh hoạt POS",
        "en": "Switched to flexible POS permission mode",
        "fr": "Passé en mode d'autorisations POS flexibles"
    },
    "ma_pin_pos_tu_4_den_6_chu_so": {
        "vi": "Mã PIN POS phải từ 4 đến 6 chữ số!",
        "en": "POS PIN must be 4 to 6 digits!",
        "fr": "Le code PIN POS doit comporter de 4 à 6 chiffres !"
    },
    "da_luu_ma_khoa_pos_thanh_cong": {
        "vi": "Đã lưu mã khóa POS thành công!",
        "en": "Saved POS lock code successfully!",
        "fr": "Code de verrouillage POS enregistré avec succès !"
    },
    "vui_long_dang_nhap_lai": {
        "vi": "Vui lòng đăng nhập lại!",
        "en": "Please log in again!",
        "fr": "Veuillez vous reconnecter !"
    },
    "da_luu_cau_hinh_cua_hang_ngan_hang_thanh_cong": {
        "vi": "Đã lưu cấu hình cửa hàng & tài khoản ngân hàng thành công!",
        "en": "Saved store configuration & bank accounts successfully!",
        "fr": "Configuration du magasin et comptes bancaires enregistrés avec succès !"
    },
    "da_luu_cau_hinh_thanh_cong": {
        "vi": "Đã lưu cấu hình thành công!",
        "en": "Configuration saved successfully!",
        "fr": "Configuration enregistrée avec succès !"
    },
    "da_luu_cuc_bo": {
        "vi": "Đã lưu cục bộ! ",
        "en": "Saved locally! ",
        "fr": "Enregistré localement ! "
    },
    "chua_duoc_phan_quyen_chuc_nang_nay": {
        "vi": "⛔ Bạn chưa được phân quyền sử dụng chức năng này!",
        "en": "⛔ You do not have permission to use this function!",
        "fr": "⛔ Vous n'êtes pas autorisé à utiliser cette fonction !"
    },
    "loi_html_modal": {
        "vi": "Lỗi HTML Modal!",
        "en": "Modal HTML Error!",
        "fr": "Erreur HTML Modal !"
    },
    "khong_lay_duoc_so_phieu_giao_hang": {
        "vi": "Không lấy được số phiếu giao hàng: ",
        "en": "Could not retrieve delivery note number: ",
        "fr": "Impossible de récupérer le numéro de bon de livraison : "
    },
    "da_luu_phieu_giao_hang": {
        "vi": "Đã lưu phiếu giao hàng!",
        "en": "Delivery note saved!",
        "fr": "Bon de livraison enregistré !"
    },
    "loi_luu_phieu_giao_hang": {
        "vi": "Lỗi lưu phiếu giao hàng: ",
        "en": "Error saving delivery note: ",
        "fr": "Erreur lors de l'enregistrement du bon de livraison : "
    },
    "file_excel_nay_rong": {
        "vi": "File Excel này rỗng!",
        "en": "This Excel file is empty!",
        "fr": "Ce fichier Excel est vide !"
    },
    "loi_doc_file_chi_tiet": {
        "vi": "<b>Lỗi đọc file!</b><br>Chi tiết: {error}",
        "en": "<b>File reading error!</b><br>Details: {error}",
        "fr": "<b>Erreur de lecture du fichier !</b><br>Détails : {error}"
    },
    "vui_long_chon_file_excel_truoc": {
        "vi": "Vui lòng chọn file Excel trước!",
        "en": "Please select an Excel file first!",
        "fr": "Veuillez d'abord sélectionner un fichier Excel !"
    },
    "he_thong_se_cap_nhat_dong_du_lieu_moi": {
        "vi": "Hệ thống sẽ cập nhật <b>{count}</b> dòng dữ liệu mới.<br><br>⚠️ <b>LƯU Ý QUAN TRỌNG:</b><br>- Dữ liệu cũ trong sheet 'Query' sẽ bị thay thế.<br>- Quá trình này sẽ chạy ngầm cho đến khi hoàn tất.",
        "en": "System will update <b>{count}</b> new data rows.<br><br>⚠️ <b>IMPORTANT NOTE:</b><br>- Old data in 'Query' sheet will be replaced.<br>- This process will run in background until completed.",
        "fr": "Le système mettra à jour <b>{count}</b> nouvelles lignes de données.<br><br>⚠️ <b>NOTE IMPORTANTE :</b><br>- Les anciennes données de la feuille 'Query' seront remplacées.<br>- Ce processus s'exécutera en arrière-plan jusqu'à la fin."
    },
    "loi_gui_du_lieu": {
        "vi": "Lỗi gửi dữ liệu: {msg}",
        "en": "Data sending error: {msg}",
        "fr": "Erreur d'envoi des données : {msg}"
    },
    "chua_chon_file_hoac_file_rong": {
        "vi": "Chưa chọn file hoặc file rỗng!",
        "en": "No file selected or file is empty!",
        "fr": "Aucun fichier sélectionné ou fichier vide !"
    },
    "file_excel_co_n_dong_xac_nhan_cap_nhat": {
        "vi": "File Excel có {count} dòng.\n\nDữ liệu cũ trong hệ thống sẽ bị thay thế hoàn toàn.\nBạn có chắc chắn muốn cập nhật không?",
        "en": "Excel file has {count} rows.\n\nOld system data will be completely replaced.\nAre you sure you want to update?",
        "fr": "Le fichier Excel contient {count} lignes.\n\nLes anciennes données seront complètement remplacées.\nÊtes-vous sûr de vouloir mettre à jour ?"
    },
    "chi_admin_hoac_dev_moi_co_quyen_doi_csdl": {
        "vi": "Chỉ tài khoản Admin hoặc Developer mới có quyền đổi CSDL!",
        "en": "Only Admin or Developer accounts have permission to switch Database!",
        "fr": "Seuls les comptes Admin ou Developer ont le droit de changer de base de données !"
    },
    "vui_long_nhap_id_hoac_url_google_sheet": {
        "vi": "Vui lòng nhập ID hoặc dán Link URL Google Sheet Master Data!",
        "en": "Please enter ID or paste URL of Google Sheet Master Data!",
        "fr": "Veuillez saisir l'ID ou coller l'URL de Google Sheet Master Data !"
    },
    "khong_the_ket_noi_toi_google_sheet_nay": {
        "vi": "Không thể kết nối tới Google Sheet này.",
        "en": "Unable to connect to this Google Sheet.",
        "fr": "Impossible de se connecter à cette Google Sheet."
    },
    "loi_he_thong_khi_luu_csdl": {
        "vi": "Lỗi hệ thống khi lưu CSDL: ",
        "en": "System error when saving database: ",
        "fr": "Erreur système lors de l'enregistrement de la base : "
    },
    "xac_nhan_ngat_ket_noi_csdl_ngoai": {
        "vi": "Bạn có chắc chắn muốn ngắt kết nối CSDL ngoài và <b>khôi phục về bảng tính mặc định</b> của hệ thống không?",
        "en": "Are you sure you want to disconnect external database and <b>restore system default spreadsheet</b>?",
        "fr": "Êtes-vous sûr de vouloir déconnecter la base externe et <b>restaurer la feuille par défaut</b> ?"
    },
    "da_khoi_phuc_csdl_ve_mac_dinh": {
        "vi": "Đã khôi phục CSDL về mặc định!",
        "en": "Restored database to default!",
        "fr": "Base de données restaurée par défaut !"
    },
    "loi_khi_khoi_phuc_csdl": {
        "vi": "Lỗi khi khôi phục CSDL.",
        "en": "Error restoring database.",
        "fr": "Erreur lors de la restauration de la base."
    },
    "vui_long_nhap_so_hoa_don": {
        "vi": "Vui lòng nhập số hóa đơn!",
        "en": "Please enter invoice number!",
        "fr": "Veuillez saisir le numéro de facture !"
    },
    "da_tim_thay_hoa_don": {
        "vi": "Đã tìm thấy hóa đơn!",
        "en": "Invoice found!",
        "fr": "Facture trouvée !"
    },
    "loi_khong_tim_thay_giao_dien_trang_chu": {
        "vi": "Lỗi: Không tìm thấy giao diện Trang chủ!",
        "en": "Error: Home interface not found!",
        "fr": "Erreur : Interface d'accueil introuvable !"
    },
    "quyen_han_chi_admin_moi_duoc_xem_nhat_ky": {
        "vi": "⛔ Quyền hạn: Chỉ ADMIN mới được xem Nhật ký!",
        "en": "⛔ Permission: Only ADMIN can view Audit Logs!",
        "fr": "⛔ Permission : Seul l'ADMIN peut voir le journal d'audit !"
    },
    "dang_tai_hoa_don": {
        "vi": "Đang tải hóa đơn {id}...",
        "en": "Loading invoice {id}...",
        "fr": "Chargement de la facture {id}..."
    },
    "xoa_cache_va_tai_lai_server": {
        "vi": "Bạn muốn xóa bộ nhớ đệm và tải lại dữ liệu mới nhất từ Server?",
        "en": "Do you want to clear cache and reload latest data from Server?",
        "fr": "Voulez-vous vider le cache et recharger les données du serveur ?"
    },
    "khong_xoa_duoc_cache_ngoai_tuyen": {
        "vi": "Không xóa được cache ngoại tuyến: ",
        "en": "Could not clear offline cache: ",
        "fr": "Impossible de vider le cache hors ligne : "
    },
    "man_hinh_cau_hinh_anh_xa_excel_chi_cho_admin": {
        "vi": "🔒 Màn hình Cấu hình & Ánh xạ cột Excel chỉ dành cho Quản trị viên (Admin)!",
        "en": "🔒 Excel Column Mapping Configuration screen is restricted to Administrators (Admin)!",
        "fr": "🔒 Écran de configuration des colonnes Excel réservé aux administrateurs (Admin) !"
    },
    "loi_thieu_html_modal": {
        "vi": "Lỗi: Thiếu HTML Modal!",
        "en": "Error: Missing Modal HTML!",
        "fr": "Erreur : HTML Modal manquant !"
    },
    "da_luu_cau_hinh_cot": {
        "vi": "✅ Đã lưu cấu hình cột!",
        "en": "✅ Saved column configuration!",
        "fr": "✅ Configuration des colonnes enregistrée !"
    },
    "cau_hinh_thay_doi_tai_lai_ngay": {
        "vi": "Cấu hình thay đổi. Bạn có muốn tải lại dữ liệu ngay?",
        "en": "Configuration changed. Do you want to reload data now?",
        "fr": "Configuration modifiée. Voulez-vous recharger les données maintenant ?"
    },
    "cap_nhat_du_lieu_action": {
        "vi": "Cập nhật dữ liệu",
        "en": "Update Data",
        "fr": "Mettre à jour les données"
    },
    "da_ap_dung_cau_hinh": {
        "vi": "Đã áp dụng: {name}",
        "en": "Applied: {name}",
        "fr": "Appliqué : {name}"
    },
    "khong_tim_thay_du_lieu_server_null": {
        "vi": "Không tìm thấy dữ liệu (Server trả về null)",
        "en": "No data found (Server returned null)",
        "fr": "Aucune donnée trouvée (Serveur a renvoyé null)"
    },
    "da_luu_ho_so_thue_tt78_nd123": {
        "vi": "✓ Đã lưu Hồ Sơ Thuế Doanh Nghiệp theo Thông tư 78 & NĐ 123!",
        "en": "✓ Saved Enterprise Tax Profile according to Circular 78 & Decree 123!",
        "fr": "✓ Profil fiscal enregistré selon la circulaire 78 et le décret 123 !"
    },
    "da_luu_cau_hinh_cong_hdet": {
        "vi": "✓ Đã lưu cấu hình Cổng HĐĐT {provider} thành công!",
        "en": "✓ Saved E-Invoice Gateway {provider} settings successfully!",
        "fr": "✓ Paramètres de passerelle de facture électronique {provider} enregistrés avec succès !"
    },
    "da_luu_cau_hinh_chu_ky_so_ca": {
        "vi": "✓ Đã lưu cấu hình Chữ Ký Số & Chứng Thư Số CA thành công!",
        "en": "✓ Saved Digital Signature & CA Certificate configuration successfully!",
        "fr": "✓ Configuration de la signature numérique et certificat CA enregistrée avec succès !"
    },
    "da_luu_dinh_muc_thue_suat_vat_pos": {
        "vi": "✓ Đã lưu định mức thuế suất VAT và quy tắc tính tiền POS!",
        "en": "✓ Saved VAT rate standards and POS calculation rules!",
        "fr": "✓ Normes de taux de TVA et règles de calcul POS enregistrées !"
    },
    "dang_kiem_tra_handshake_hdet": {
        "vi": "Đang kiểm tra handshake với Cổng Hóa Đơn Điện Tử...",
        "en": "Testing handshake with E-Invoice Gateway...",
        "fr": "Vérification du handshake avec la passerelle de facture électronique..."
    },
    "ket_noi_cong_hdet_thanh_cong": {
        "vi": "✓ Kết nối Cổng HĐĐT {provider} thành công! (Mã phản hồi: HTTP 200 OK, Độ trễ: {latency}ms)",
        "en": "✓ Connected to E-Invoice Gateway {provider} successfully! (Response: HTTP 200 OK, Latency: {latency}ms)",
        "fr": "✓ Connexion réussie à la passerelle {provider} ! (Code : HTTP 200 OK, Latence : {latency}ms)"
    },
    "chung_thu_so_hop_le": {
        "vi": "✓ Chứng thư số hợp lệ! Trạng thái OCSP/CRL: Hoạt động bình thường (Còn {days} ngày)",
        "en": "✓ Valid digital certificate! OCSP/CRL status: Normal operation ({days} days remaining)",
        "fr": "✓ Certificat numérique valide ! Statut OCSP/CRL : Normal ({days} jours restants)"
    },
    "canh_bao_chung_thu_so_het_hieu_luc": {
        "vi": "⚠️ Cảnh báo: Chứng thư số đã hết hiệu lực ngày {date}! Vui lòng gia hạn chữ ký số!",
        "en": "⚠️ Warning: Digital certificate expired on {date}! Please renew digital signature!",
        "fr": "⚠️ Attention : Le certificat numérique a expiré le {date} ! Veuillez renouveler la signature !"
    },
    "man_hinh_cau_hinh_chi_nhanh_chi_cho_admin": {
        "vi": "🔒 Màn hình Cấu hình Cửa hàng / Kho chỉ dành cho Quản trị viên (Admin)!",
        "en": "🔒 Store / Warehouse Configuration screen is restricted to Administrators (Admin)!",
        "fr": "🔒 Écran de configuration Magasin / Entrepôt réservé aux administrateurs (Admin) !"
    },
    "da_dong_bo_chi_nhanh_tu_sheet": {
        "vi": "✓ Đã đồng bộ {count} chi nhánh & kho hàng từ Google Sheets thành công!",
        "en": "✓ Synchronized {count} branches & warehouses from Google Sheets successfully!",
        "fr": "✓ {count} succursales et entrepôts synchronisés depuis Google Sheets avec succès !"
    },
    "da_tai_chi_nhanh_tu_bo_nho_cuc_bo": {
        "vi": "Đã tải dữ liệu chi nhánh từ bộ nhớ cục bộ ERP (Offline)",
        "en": "Loaded branch data from local ERP cache (Offline)",
        "fr": "Données des succursales chargées depuis la mémoire locale ERP (Hors ligne)"
    },
    "da_lam_moi_danh_sach_chi_nhanh_erp": {
        "vi": "✓ Đã làm mới danh sách chi nhánh & kho hàng ERP!",
        "en": "✓ Refreshed ERP branch & warehouse list!",
        "fr": "✓ Liste des succursales et entrepôts ERP actualisée !"
    },
    "da_dien_san_thong_tin_chi_nhanh": {
        "vi": "✓ Đã điền sẵn thông tin chi nhánh [{store}] từ Sheet!",
        "en": "✓ Pre-filled branch information [{store}] from Sheet!",
        "fr": "✓ Informations de la succursale [{store}] pré-remplies depuis la feuille !"
    },
    "vui_long_nhap_ma_chi_nhanh": {
        "vi": "Vui lòng nhập Mã Chi Nhánh (Dept Code)!",
        "en": "Please enter Branch Code (Dept Code)!",
        "fr": "Veuillez saisir le code de succursale (Dept Code) !"
    },
    "da_dong_bo_chi_nhanh_len_sheet": {
        "vi": "✓ Đã đồng bộ chi nhánh lên Google Sheets thành công!",
        "en": "✓ Synchronized branch to Google Sheets successfully!",
        "fr": "✓ Succursale synchronisée sur Google Sheets avec succès !"
    },
    "da_luu_thong_tin_chi_nhanh_kho_thanh_cong": {
        "vi": "✓ Đã lưu thông tin chi nhánh / kho hàng thành công!",
        "en": "✓ Saved branch / warehouse information successfully!",
        "fr": "✓ Informations sur la succursale / entrepôt enregistrées avec succès !"
    },
    "da_kich_hoat_lam_viec_tai_chi_nhanh": {
        "vi": "✓ Đã kích hoạt làm việc tại chi nhánh [{name}]!",
        "en": "✓ Activated work at branch [{name}]!",
        "fr": "✓ Travail activé à la succursale [{name}] !"
    },
    "khong_the_xoa_chi_nhanh_hoat_dong": {
        "vi": "⚠️ Không thể xóa chi nhánh đang được chọn làm chi nhánh hoạt động!",
        "en": "⚠️ Cannot delete the branch currently set as active branch!",
        "fr": "⚠️ Impossible de supprimer la succursale actuellement active !"
    },
    "xac_nhan_xoa_chi_nhanh": {
        "vi": "Bạn có chắc chắn muốn xóa chi nhánh / kho [{name}] ({code})?",
        "en": "Are you sure you want to delete branch / warehouse [{name}] ({code})?",
        "fr": "Êtes-vous sûr de vouloir supprimer la succursale / entrepôt [{name}] ({code}) ?"
    },
    "da_xoa_chi_nhanh_khoi_sheet": {
        "vi": "✓ Đã xóa chi nhánh khỏi Google Sheets thành công!",
        "en": "✓ Deleted branch from Google Sheets successfully!",
        "fr": "✓ Succursale supprimée de Google Sheets avec succès !"
    },
    "da_xoa_chi_nhanh_thanh_cong": {
        "vi": "✓ Đã xóa chi nhánh [{name}] thành công!",
        "en": "✓ Deleted branch [{name}] successfully!",
        "fr": "✓ Succursale [{name}] supprimée avec succès !"
    },
    "dang_chuan_bi_thu_vien_xuat_excel": {
        "vi": "Đang chuẩn bị thư viện xuất Excel...",
        "en": "Preparing Excel export library...",
        "fr": "Préparation de la bibliothèque d'export Excel..."
    },
    "da_xuat_excel_danh_sach_chi_nhanh": {
        "vi": "✓ Đã xuất file Excel danh sách chi nhánh thành công!",
        "en": "✓ Exported branch list Excel file successfully!",
        "fr": "✓ Fichier Excel de la liste des succursales exporté avec succès !"
    },
    "da_luu_cai_dat_dong_bo_sheets": {
        "vi": "✓ Đã lưu cài đặt kết nối và quy tắc đồng bộ Google Sheets!",
        "en": "✓ Saved Google Sheets connection and sync settings!",
        "fr": "✓ Paramètres de connexion et de synchronisation Google Sheets enregistrés !"
    },
    "dang_kiem_tra_ket_noi_drive_sheets": {
        "vi": "Đang kiểm tra kết nối với Google Drive / Sheets API...",
        "en": "Checking connection with Google Drive / Sheets API...",
        "fr": "Vérification de la connexion avec Google Drive / Sheets API..."
    },
    "ket_noi_sheets_api_hoan_hao": {
        "vi": "✓ Kết nối Google Sheets API hoàn hảo! (Độ trễ: {latency}ms)",
        "en": "✓ Connected to Google Sheets API perfectly! (Latency: {latency}ms)",
        "fr": "✓ Connexion Google Sheets API parfaite ! (Latence : {latency}ms)"
    },
    "bat_dau_dong_bo_du_lieu_dam_may": {
        "vi": "Bắt đầu tiến trình đồng bộ dữ liệu đám mây...",
        "en": "Starting cloud data synchronization process...",
        "fr": "Démarrage du processus de synchronisation des données cloud..."
    },
    "dong_bo_sheets_thanh_cong_hoan_hao": {
        "vi": "✓ Đồng bộ dữ liệu Google Sheets thành công hoàn hảo!",
        "en": "✓ Google Sheets data synchronized perfectly!",
        "fr": "✓ Données Google Sheets synchronisées parfaitement !"
    },
    "da_tao_va_tai_ban_sao_luu": {
        "vi": "✓ Đã tạo và tải bản sao lưu hệ thống [{filename}]!",
        "en": "✓ Created and downloaded system backup [{filename}]!",
        "fr": "✓ Sauvegarde système [{filename}] créée et téléchargée !"
    },
    "da_xuat_file_sao_luu_excel": {
        "vi": "✓ Đã xuất file sao lưu Excel [{filename}] thành công!",
        "en": "✓ Exported backup Excel file [{filename}] successfully!",
        "fr": "✓ Fichier de sauvegarde Excel [{filename}] exporté avec succès !"
    },
    "da_luu_snapshot_vao_trinh_duyet": {
        "vi": "✓ Đã lưu Bản Snapshot Nóng vào bộ nhớ trình duyệt!",
        "en": "✓ Saved Hot Snapshot to browser storage!",
        "fr": "✓ Instantané chaud enregistré dans le stockage du navigateur !"
    },
    "bo_nho_thiet_bi_day_tai_json": {
        "vi": "Bộ nhớ thiết bị đầy, vui lòng tải file JSON về máy!",
        "en": "Device storage full, please download JSON file to machine!",
        "fr": "Mémoire de l'appareil pleine, veuillez télécharger le fichier JSON !"
    },
    "xac_nhan_phuc_hoi_snapshot": {
        "vi": "Xác nhận phục hồi toàn bộ hệ thống về thời điểm [{timestamp}] ({name})?",
        "en": "Confirm restore entire system to point [{timestamp}] ({name})?",
        "fr": "Confirmer la restauration du système complet à [{timestamp}] ({name}) ?"
    },
    "da_phuc_hoi_du_lieu_tu_snapshot": {
        "vi": "✓ Đã phục hồi dữ liệu từ bản Snapshot [{name}] thành công!",
        "en": "✓ Restored data from Snapshot [{name}] successfully!",
        "fr": "✓ Données restaurées depuis l'instantané [{name}] avec succès !"
    },
    "loi_phuc_hoi_prefix": {
        "vi": "Lỗi phục hồi: ",
        "en": "Restore error: ",
        "fr": "Erreur de restauration : "
    },
    "da_xoa_ban_snapshot": {
        "vi": "Đã xóa bản snapshot!",
        "en": "Snapshot deleted!",
        "fr": "Instantané supprimé !"
    },
    "da_nap_va_xac_thuc_ban_sao_luu": {
        "vi": "✓ Đã nạp và xác thực file bản sao lưu thành công!",
        "en": "✓ Loaded and verified backup file successfully!",
        "fr": "✓ Fichier de sauvegarde chargé et vérifié avec succès !"
    },
    "file_khong_dung_dinh_dang_json_sao_luu": {
        "vi": "File không đúng định dạng JSON bản sao lưu hợp lệ!",
        "en": "File is not a valid backup JSON format!",
        "fr": "Le fichier n'est pas un format JSON de sauvegarde valide !"
    },
    "vui_long_chon_file_sao_luu_truoc": {
        "vi": "Vui lòng chọn file bản sao lưu trước!",
        "en": "Please select a backup file first!",
        "fr": "Veuillez d'abord sélectionner un fichier de sauvegarde !"
    },
    "ma_pin_quan_ly_khong_chinh_xac": {
        "vi": "❌ Mã PIN Quản lý không chính xác!",
        "en": "❌ Manager PIN is incorrect!",
        "fr": "❌ Le code PIN de gestion est incorrect !"
    },
    "phuc_hoi_toan_dien_erp_thanh_cong": {
        "vi": "✓ Phục hồi toàn diện dữ liệu hệ thống ERP thành công!",
        "en": "✓ Comprehensive ERP system data restored successfully!",
        "fr": "✓ Données complètes du système ERP restaurées avec succès !"
    },
    "loi_trong_qua_trinh_khoi_phuc": {
        "vi": "Lỗi trong quá trình khôi phục: ",
        "en": "Error during recovery process: ",
        "fr": "Erreur pendant le processus de récupération : "
    },
    "da_xuat_audit_log_ra_excel": {
        "vi": "✓ Đã xuất báo cáo Audit Log ra Excel thành công!",
        "en": "✓ Exported Audit Log report to Excel successfully!",
        "fr": "✓ Rapport Audit Log exporté vers Excel avec succès !"
    },
    "da_don_dep_ban_ghi_log_cu": {
        "vi": "✓ Đã dọn dẹp {count} bản ghi log cũ!",
        "en": "✓ Cleaned up {count} old log records!",
        "fr": "✓ Nettoyé {count} anciens enregistrements de log !"
    },
    "xac_nhan_xoa_tu_khoa_tu_dien": {
        "vi": "Bạn có chắc chắn muốn xóa từ khóa [{key}] khỏi từ điển không?",
        "en": "Are you sure you want to delete keyword [{key}] from dictionary?",
        "fr": "Êtes-vous sûr de vouloir supprimer le mot-clé [{key}] du dictionnaire ?"
    }
}

# Regex replacements in js_module_settings.html
repl_list = [
    # 1. showToast("Phải có ít nhất 1 mô hình ngành hàng được kích hoạt!", "error");
    (
        r'showToast\("Phải có ít nhất 1 mô hình ngành hàng được kích hoạt!", "error"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('phai_co_it_nhat_1_mo_hinh_nganh_hang_kich_hoat') : 'Phải có ít nhất 1 mô hình ngành hàng được kích hoạt!', 'error')"
    ),
    # 2. showToast("✓ Đã cập nhật trạng thái mô hình ngành hàng ERP!", "info");
    (
        r'showToast\("✓ Đã cập nhật trạng thái mô hình ngành hàng ERP!", "info"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_cap_nhat_trang_thai_mo_hinh_nganh_hang_erp') : '✓ Đã cập nhật trạng thái mô hình ngành hàng ERP!', 'info')"
    ),
    # 3. showToast(`✓ Đã chọn Profile [${MQ_INDUSTRY_PROFILES[key]?.name || key}] làm ngành sản xuất chính!`, "success");
    (
        r'showToast\(`✓ Đã chọn Profile \[\$\{MQ_INDUSTRY_PROFILES\[key\]\?\.name \|\| key\}\] làm ngành sản xuất chính!`, "success"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_chon_profile_nganh_san_xuat_chinh', { name: MQ_INDUSTRY_PROFILES[key]?.name || key }) : `✓ Đã chọn Profile [${MQ_INDUSTRY_PROFILES[key]?.name || key}] làm ngành sản xuất chính!`, 'success')"
    ),
    # 4. showToast("Đang kích hoạt quy trình chuyển đổi số dư sang Thông tư 99/2025/TT-BTC (Điều 29)...", "info");
    (
        r'showToast\("Đang kích hoạt quy trình chuyển đổi số dư sang Thông tư 99/2025/TT-BTC \(Điều 29\)\.\.\.", "info"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('dang_kich_hoat_chuyen_doi_tt99') : 'Đang kích hoạt quy trình chuyển đổi số dư sang Thông tư 99/2025/TT-BTC (Điều 29)...', 'info')"
    ),
    # 5. showToast("✓ Hoàn tất đối soát và tự động ánh xạ 100% hệ thống tài khoản sang Thông tư 99/2025/TT-BTC!", "success");
    (
        r'showToast\("✓ Hoàn tất đối soát và tự động ánh xạ 100% hệ thống tài khoản sang Thông tư 99/2025/TT-BTC!", "success"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('hoan_tat_anh_xa_tt99') : '✓ Hoàn tất đối soát và tự động ánh xạ 100% hệ thống tài khoản sang Thông tư 99/2025/TT-BTC!', 'success')"
    ),
    # 6. res.message || "Đã lưu vào bảng Config_System thành công!"
    (
        r'res\.message \|\| "Đã lưu vào bảng Config_System thành công!"',
        "res.message || ((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_luu_vao_bang_config_system_thanh_cong') : 'Đã lưu vào bảng Config_System thành công!')"
    ),
    # 7. showToast("✓ Đã lưu toàn bộ cấu hình hệ thống ERP Dynamic thành công!", "success");
    (
        r'showToast\("✓ Đã lưu toàn bộ cấu hình hệ thống ERP Dynamic thành công!", "success"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_luu_toan_bo_cau_hinh_erp_dynamic_thanh_cong') : '✓ Đã lưu toàn bộ cấu hình hệ thống ERP Dynamic thành công!', 'success')"
    ),
    # 8. showToast("🔒 Màn hình Quản trị & Cài đặt hệ thống chỉ dành cho Quản trị viên (Admin)!", "error");
    (
        r'showToast\("🔒 Màn hình Quản trị & Cài đặt hệ thống chỉ dành cho Quản trị viên \(Admin\)!", "error"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('man_hinh_quan_tri_chi_danh_cho_admin') : '🔒 Màn hình Quản trị & Cài đặt hệ thống chỉ dành cho Quản trị viên (Admin)!', 'error')"
    ),
    # 9. showToast("✓ Đã lưu cấu hình Phân hệ Trợ lý AI & Brain RAG thành công!", "success");
    (
        r'showToast\("✓ Đã lưu cấu hình Phân hệ Trợ lý AI & Brain RAG thành công!", "success"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_luu_cau_hinh_tro_ly_ai_brain_rag') : '✓ Đã lưu cấu hình Phân hệ Trợ lý AI & Brain RAG thành công!', 'success')"
    ),
    # 10. checked ? 'Đã kích hoạt chế độ khóa toàn bộ chức năng POS cho nhân viên!' : 'Đã chuyển sang chế độ phân quyền linh hoạt POS'
    (
        r"checked \? 'Đã kích hoạt chế độ khóa toàn bộ chức năng POS cho nhân viên!' : 'Đã chuyển sang chế độ phân quyền linh hoạt POS'",
        "checked ? ((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_kich_hoat_khoa_pos_nhan_vien') : 'Đã kích hoạt chế độ khóa toàn bộ chức năng POS cho nhân viên!') : ((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_chuyen_sang_phan_quyen_linh_hoat_pos') : 'Đã chuyển sang chế độ phân quyền linh hoạt POS')"
    ),
    # 11. showToast('Mã PIN POS phải từ 4 đến 6 chữ số!', 'error');
    (
        r"showToast\('Mã PIN POS phải từ 4 đến 6 chữ số!', 'error'\)",
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('ma_pin_pos_tu_4_den_6_chu_so') : 'Mã PIN POS phải từ 4 đến 6 chữ số!', 'error')"
    ),
    # 12. showToast('Đã lưu mã khóa POS thành công!', 'success');
    (
        r"showToast\('Đã lưu mã khóa POS thành công!', 'success'\)",
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_luu_ma_khoa_pos_thanh_cong') : 'Đã lưu mã khóa POS thành công!', 'success')"
    ),
    # 13. showToast("Vui lòng đăng nhập lại!", "error");
    (
        r'showToast\("Vui lòng đăng nhập lại!", "error"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('vui_long_dang_nhap_lai') : 'Vui lòng đăng nhập lại!', 'error')"
    ),
    # 14. showToast("Đã lưu cấu hình cửa hàng & tài khoản ngân hàng thành công!", "success");
    (
        r'showToast\("Đã lưu cấu hình cửa hàng & tài khoản ngân hàng thành công!", "success"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_luu_cau_hinh_cua_hang_ngan_hang_thanh_cong') : 'Đã lưu cấu hình cửa hàng & tài khoản ngân hàng thành công!', 'success')"
    ),
    # 15. res.message || "Đã lưu cấu hình thành công!"
    (
        r'res\.message \|\| "Đã lưu cấu hình thành công!"',
        "res.message || ((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_luu_cau_hinh_thanh_cong') : 'Đã lưu cấu hình thành công!')"
    ),
    # 16. "Đã lưu cục bộ! " + (err.message || err)
    (
        r'"Đã lưu cục bộ! " \+ \(err\.message \|\| err\)',
        "((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_luu_cuc_bo') : 'Đã lưu cục bộ! ') + (err.message || err)"
    ),
    # 17. showToast("⛔ Bạn chưa được phân quyền sử dụng chức năng này!", "error");
    (
        r'showToast\("⛔ Bạn chưa được phân quyền sử dụng chức năng này!", "error"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('chua_duoc_phan_quyen_chuc_nang_nay') : '⛔ Bạn chưa được phân quyền sử dụng chức năng này!', 'error')"
    ),
    # 19. showToast("Lỗi HTML Modal!", "error");
    (
        r'showToast\("Lỗi HTML Modal!", "error"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('loi_html_modal') : 'Lỗi HTML Modal!', 'error')"
    ),
    # 20. 'Không lấy được số phiếu giao hàng: ' + (error.message || error)
    (
        r"'Không lấy được số phiếu giao hàng: ' \+ \(error\.message \|\| error\)",
        "((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('khong_lay_duoc_so_phieu_giao_hang') : 'Không lấy được số phiếu giao hàng: ') + (error.message || error)"
    ),
    # 21. showToast("Đã lưu phiếu giao hàng!", "success");
    (
        r'showToast\("Đã lưu phiếu giao hàng!", "success"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_luu_phieu_giao_hang') : 'Đã lưu phiếu giao hàng!', 'success')"
    ),
    # 23. 'Lỗi lưu phiếu giao hàng: ' + (error.message || error)
    (
        r"'Lỗi lưu phiếu giao hàng: ' \+ \(error\.message \|\| error\)",
        "((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('loi_luu_phieu_giao_hang') : 'Lỗi lưu phiếu giao hàng: ') + (error.message || error)"
    ),
    # 24. showError("File Excel này rỗng!");
    (
        r'showError\("File Excel này rỗng!"\)',
        "showError((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('file_excel_nay_rong') : 'File Excel này rỗng!')"
    ),
    # 25. showError(`<b>Lỗi đọc file!</b><br>Chi tiết: ${err.message}`);
    (
        r'showError\(`<b>Lỗi đọc file!<\/b><br>Chi tiết: \$\{err\.message\}`\)',
        "showError((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('loi_doc_file_chi_tiet', { error: err.message }) : `<b>Lỗi đọc file!</b><br>Chi tiết: ${err.message}`)"
    ),
    # 26. showToast("Vui lòng chọn file Excel trước!", "error");
    (
        r'showToast\("Vui lòng chọn file Excel trước!", "error"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('vui_long_chon_file_excel_truoc') : 'Vui lòng chọn file Excel trước!', 'error')"
    ),
    # 27. confirmAction(`Hệ thống sẽ cập nhật <b>${tempExcelData.length}</b> dòng dữ liệu mới.<br><br>⚠️ <b>LƯU Ý QUAN TRỌNG:</b><br>- Dữ liệu cũ trong sheet 'Query' sẽ bị thay thế.<br>- Quá trình này sẽ chạy ngầm cho đến khi hoàn tất.`
    (
        r"confirmAction\(`Hệ thống sẽ cập nhật <b>\$\{tempExcelData\.length\}<\/b> dòng dữ liệu mới\.<br><br>⚠️ <b>LƯU Ý QUAN TRỌNG:<\/b><br>- Dữ liệu cũ trong sheet 'Query' sẽ bị thay thế\.<br>- Quá trình này sẽ chạy ngầm cho đến khi hoàn tất\.`",
        "confirmAction((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('he_thong_se_cap_nhat_dong_du_lieu_moi', { count: tempExcelData.length }) : `Hệ thống sẽ cập nhật <b>${tempExcelData.length}</b> dòng dữ liệu mới.<br><br>⚠️ <b>LƯU Ý QUAN TRỌNG:</b><br>- Dữ liệu cũ trong sheet 'Query' sẽ bị thay thế.<br>- Quá trình này sẽ chạy ngầm cho đến khi hoàn tất.`"
    ),
    # 28. showError(`Lỗi gửi dữ liệu: ${msg}`);
    (
        r'showError\(`Lỗi gửi dữ liệu: \$\{msg\}`\)',
        "showError((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('loi_gui_du_lieu', { msg: msg }) : `Lỗi gửi dữ liệu: ${msg}`)"
    ),
    # 29. showToast("Chưa chọn file hoặc file rỗng!", "error");
    (
        r'showToast\("Chưa chọn file hoặc file rỗng!", "error"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('chua_chon_file_hoac_file_rong') : 'Chưa chọn file hoặc file rỗng!', 'error')"
    ),
    # 30. `File Excel có ${tempExcelData.length} dòng.\n\nDữ liệu cũ trong hệ thống sẽ bị thay thế hoàn toàn.\nBạn có chắc chắn muốn cập nhật không?`
    (
        r"`File Excel có \$\{tempExcelData\.length\} dòng\.\r?\n\r?\nDữ liệu cũ trong hệ thống sẽ bị thay thế hoàn toàn\.\r?\nBạn có chắc chắn muốn cập nhật không\?`",
        "(typeof i18n !== 'undefined' && i18n.t) ? i18n.t('file_excel_co_n_dong_xac_nhan_cap_nhat', { count: tempExcelData.length }) : `File Excel có ${tempExcelData.length} dòng.\n\nDữ liệu cũ trong hệ thống sẽ bị thay thế hoàn toàn.\nBạn có chắc chắn muốn cập nhật không?`"
    ),
    # 32 & 38. showToast("Chỉ tài khoản Admin hoặc Developer mới có quyền đổi CSDL!", "error");
    (
        r'showToast\("Chỉ tài khoản Admin hoặc Developer mới có quyền đổi CSDL!", "error"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('chi_admin_hoac_dev_moi_co_quyen_doi_csdl') : 'Chỉ tài khoản Admin hoặc Developer mới có quyền đổi CSDL!', 'error')"
    ),
    # 33. showToast("Vui lòng nhập ID hoặc dán Link URL Google Sheet Master Data!", "error");
    (
        r'showToast\("Vui lòng nhập ID hoặc dán Link URL Google Sheet Master Data!", "error"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('vui_long_nhap_id_hoac_url_google_sheet') : 'Vui lòng nhập ID hoặc dán Link URL Google Sheet Master Data!', 'error')"
    ),
    # 36. res ? res.message : "Không thể kết nối tới Google Sheet này."
    (
        r'res \? res\.message : "Không thể kết nối tới Google Sheet này\."',
        "res ? res.message : ((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('khong_the_ket_noi_toi_google_sheet_nay') : 'Không thể kết nối tới Google Sheet này.')"
    ),
    # 37. "Lỗi hệ thống khi lưu CSDL: " + (err.message || err)
    (
        r'"Lỗi hệ thống khi lưu CSDL: " \+ \(err\.message \|\| err\)',
        "((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('loi_he_thong_khi_luu_csdl') : 'Lỗi hệ thống khi lưu CSDL: ') + (err.message || err)"
    ),
    # 39. confirmAction("Bạn có chắc chắn muốn ngắt kết nối CSDL ngoài và <b>khôi phục về bảng tính mặc định</b> của hệ thống không?"
    (
        r'confirmAction\("Bạn có chắc chắn muốn ngắt kết nối CSDL ngoài và <b>khôi phục về bảng tính mặc định<\/b> của hệ thống không\?"',
        "confirmAction((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('xac_nhan_ngat_ket_noi_csdl_ngoai') : 'Bạn có chắc chắn muốn ngắt kết nối CSDL ngoài và <b>khôi phục về bảng tính mặc định</b> của hệ thống không?'"
    ),
    # 40. showToast("Đã khôi phục CSDL về mặc định!", "success");
    (
        r'showToast\("Đã khôi phục CSDL về mặc định!", "success"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_khoi_phuc_csdl_ve_mac_dinh') : 'Đã khôi phục CSDL về mặc định!', 'success')"
    ),
    # 42. res ? res.message : "Lỗi khi khôi phục CSDL."
    (
        r'res \? res\.message : "Lỗi khi khôi phục CSDL\."',
        "res ? res.message : ((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('loi_khi_khoi_phuc_csdl') : 'Lỗi khi khôi phục CSDL.')"
    ),
    # 44. showToast("Vui lòng nhập số hóa đơn!", "error");
    (
        r'showToast\("Vui lòng nhập số hóa đơn!", "error"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('vui_long_nhap_so_hoa_don') : 'Vui lòng nhập số hóa đơn!', 'error')"
    ),
    # 45. showToast("Đã tìm thấy hóa đơn!", "success");
    (
        r'showToast\("Đã tìm thấy hóa đơn!", "success"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_tim_thay_hoa_don') : 'Đã tìm thấy hóa đơn!', 'success')"
    ),
    # 48. showToast("Lỗi: Không tìm thấy giao diện Trang chủ!", "error");
    (
        r'showToast\("Lỗi: Không tìm thấy giao diện Trang chủ!", "error"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('loi_khong_tim_thay_giao_dien_trang_chu') : 'Lỗi: Không tìm thấy giao diện Trang chủ!', 'error')"
    ),
    # 49. showToast("⛔ Quyền hạn: Chỉ ADMIN mới được xem Nhật ký!", "error");
    (
        r'showToast\("⛔ Quyền hạn: Chỉ ADMIN mới được xem Nhật ký!", "error"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('quyen_han_chi_admin_moi_duoc_xem_nhat_ky') : '⛔ Quyền hạn: Chỉ ADMIN mới được xem Nhật ký!', 'error')"
    ),
    # 50. showToast("Đang tải hóa đơn " + id + "...", "info");
    (
        r'showToast\("Đang tải hóa đơn " \+ id \+ "\.\.\.", "info"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('dang_tai_hoa_don', { id: id }) : 'Đang tải hóa đơn ' + id + '...', 'info')"
    ),
    # 53. confirm("Bạn muốn xóa bộ nhớ đệm và tải lại dữ liệu mới nhất từ Server?")
    (
        r'confirm\("Bạn muốn xóa bộ nhớ đệm và tải lại dữ liệu mới nhất từ Server\?"\)',
        "confirm((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('xoa_cache_va_tai_lai_server') : 'Bạn muốn xóa bộ nhớ đệm và tải lại dữ liệu mới nhất từ Server?')"
    ),
    # 54. 'Không xóa được cache ngoại tuyến: ' + (error.message || error)
    (
        r"'Không xóa được cache ngoại tuyến: ' \+ \(error\.message \|\| error\)",
        "((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('khong_xoa_duoc_cache_ngoai_tuyen') : 'Không xóa được cache ngoại tuyến: ') + (error.message || error)"
    ),
    # 55. showToast("🔒 Màn hình Cấu hình & Ánh xạ cột Excel chỉ dành cho Quản trị viên (Admin)!", "error");
    (
        r'showToast\("🔒 Màn hình Cấu hình & Ánh xạ cột Excel chỉ dành cho Quản trị viên \(Admin\)!", "error"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('man_hinh_cau_hinh_anh_xa_excel_chi_cho_admin') : '🔒 Màn hình Cấu hình & Ánh xạ cột Excel chỉ dành cho Quản trị viên (Admin)!', 'error')"
    ),
    # 56. showToast("Lỗi: Thiếu HTML Modal!", "error");
    (
        r'showToast\("Lỗi: Thiếu HTML Modal!", "error"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('loi_thieu_html_modal') : 'Lỗi: Thiếu HTML Modal!', 'error')"
    ),
    # 57. showToast("✅ Đã lưu cấu hình cột!", "success");
    (
        r'showToast\("✅ Đã lưu cấu hình cột!", "success"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_luu_cau_hinh_cot') : '✅ Đã lưu cấu hình cột!', 'success')"
    ),
    # 58. confirmAction("Cấu hình thay đổi. Bạn có muốn tải lại dữ liệu ngay?", forceReloadData, "Cập nhật dữ liệu")
    (
        r'confirmAction\("Cấu hình thay đổi\. Bạn có muốn tải lại dữ liệu ngay\?", forceReloadData, "Cập nhật dữ liệu"\)',
        "confirmAction((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('cau_hinh_thay_doi_tai_lai_ngay') : 'Cấu hình thay đổi. Bạn có muốn tải lại dữ liệu ngay?', forceReloadData, (typeof i18n !== 'undefined' && i18n.t) ? i18n.t('cap_nhat_du_lieu_action') : 'Cập nhật dữ liệu')"
    ),
    # 60. showToast(`Đã áp dụng: ${name}`, "success");
    (
        r'showToast\(`Đã áp dụng: \$\{name\}`, "success"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_ap_dung_cau_hinh', { name: name }) : `Đã áp dụng: ${name}`, 'success')"
    ),
    # 62. showToast("Không tìm thấy dữ liệu (Server trả về null)!", "error");
    (
        r'showToast\("Không tìm thấy dữ liệu \(Server trả về null\)!", "error"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('khong_tim_thay_du_lieu_server_null') : 'Không tìm thấy dữ liệu (Server trả về null)!', 'error')"
    ),
    # 63. showToast("✓ Đã lưu Hồ Sơ Thuế Doanh Nghiệp theo Thông tư 78 & NĐ 123!", "success");
    (
        r'showToast\("✓ Đã lưu Hồ Sơ Thuế Doanh Nghiệp theo Thông tư 78 & NĐ 123!", "success"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_luu_ho_so_thue_tt78_nd123') : '✓ Đã lưu Hồ Sơ Thuế Doanh Nghiệp theo Thông tư 78 & NĐ 123!', 'success')"
    ),
    # 64. showToast(`✓ Đã lưu cấu hình Cổng HĐĐT ${cfg.vatProvider} thành công!`, "success");
    (
        r'showToast\(`✓ Đã lưu cấu hình Cổng HĐĐT \$\{cfg\.vatProvider\} thành công!`, "success"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_luu_cau_hinh_cong_hdet', { provider: cfg.vatProvider }) : `✓ Đã lưu cấu hình Cổng HĐĐT ${cfg.vatProvider} thành công!`, 'success')"
    ),
    # 65. showToast("✓ Đã lưu cấu hình Chữ Ký Số & Chứng Thư Số CA thành công!", "success");
    (
        r'showToast\("✓ Đã lưu cấu hình Chữ Ký Số & Chứng Thư Số CA thành công!", "success"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_luu_cau_hinh_chu_ky_so_ca') : '✓ Đã lưu cấu hình Chữ Ký Số & Chứng Thư Số CA thành công!', 'success')"
    ),
    # 66. showToast("✓ Đã lưu định mức thuế suất VAT và quy tắc tính tiền POS!", "success");
    (
        r'showToast\("✓ Đã lưu định mức thuế suất VAT và quy tắc tính tiền POS!", "success"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_luu_dinh_muc_thue_suat_vat_pos') : '✓ Đã lưu định mức thuế suất VAT và quy tắc tính tiền POS!', 'success')"
    ),
    # 67. showToast("Đang kiểm tra handshake với Cổng Hóa Đơn Điện Tử...", "info");
    (
        r'showToast\("Đang kiểm tra handshake với Cổng Hóa Đơn Điện Tử\.\.\.", "info"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('dang_kiem_tra_handshake_hdet') : 'Đang kiểm tra handshake với Cổng Hóa Đơn Điện Tử...', 'info')"
    ),
    # 68. showToast(`✓ Kết nối Cổng HĐĐT ${provider} thành công! (Mã phản hồi: HTTP 200 OK, Độ trễ: ${latency}ms)`, "success");
    (
        r'showToast\(`✓ Kết nối Cổng HĐĐT \$\{provider\} thành công! \(Mã phản hồi: HTTP 200 OK, Độ trễ: \$\{latency\}ms\)`, "success"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('ket_noi_cong_hdet_thanh_cong', { provider: provider, latency: latency }) : `✓ Kết nối Cổng HĐĐT ${provider} thành công! (Mã phản hồi: HTTP 200 OK, Độ trễ: ${latency}ms)`, 'success')"
    ),
    # 69. showToast(`✓ Chứng thư số hợp lệ! Trạng thái OCSP/CRL: Hoạt động bình thường (Còn ${diffDays} ngày)`, "success");
    (
        r'showToast\(`✓ Chứng thư số hợp lệ! Trạng thái OCSP\/CRL: Hoạt động bình thường \(Còn \$\{diffDays\} ngày\)`, "success"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('chung_thu_so_hop_le', { days: diffDays }) : `✓ Chứng thư số hợp lệ! Trạng thái OCSP/CRL: Hoạt động bình thường (Còn ${diffDays} ngày)`, 'success')"
    ),
    # 70. showToast(`⚠️ Cảnh báo: Chứng thư số đã hết hiệu lực ngày ${certTo}! Vui lòng gia hạn chữ ký số!`, "error");
    (
        r'showToast\(`⚠️ Cảnh báo: Chứng thư số đã hết hiệu lực ngày \$\{certTo\}! Vui lòng gia hạn chữ ký số!`, "error"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('canh_bao_chung_thu_so_het_hieu_luc', { date: certTo }) : `⚠️ Cảnh báo: Chứng thư số đã hết hiệu lực ngày ${certTo}! Vui lòng gia hạn chữ ký số!`, 'error')"
    ),
    # 71. showToast("🔒 Màn hình Cấu hình Cửa hàng / Kho chỉ dành cho Quản trị viên (Admin)!", "error");
    (
        r'showToast\("🔒 Màn hình Cấu hình Cửa hàng \/ Kho chỉ dành cho Quản trị viên \(Admin\)!", "error"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('man_hinh_cau_hinh_chi_nhanh_chi_cho_admin') : '🔒 Màn hình Cấu hình Cửa hàng / Kho chỉ dành cho Quản trị viên (Admin)!', 'error')"
    ),
    # 72. showToast(`✓ Đã đồng bộ ${mergedBranches.length} chi nhánh & kho hàng từ Google Sheets thành công!`, "success");
    (
        r'showToast\(`✓ Đã đồng bộ \$\{mergedBranches\.length\} chi nhánh & kho hàng từ Google Sheets thành công!`, "success"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_dong_bo_chi_nhanh_tu_sheet', { count: mergedBranches.length }) : `✓ Đã đồng bộ ${mergedBranches.length} chi nhánh & kho hàng từ Google Sheets thành công!`, 'success')"
    ),
    # 73. showToast("Đã tải dữ liệu chi nhánh từ bộ nhớ cục bộ ERP (Offline)", "info");
    (
        r'showToast\("Đã tải dữ liệu chi nhánh từ bộ nhớ cục bộ ERP \(Offline\)", "info"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_tai_chi_nhanh_tu_bo_nho_cuc_bo') : 'Đã tải dữ liệu chi nhánh từ bộ nhớ cục bộ ERP (Offline)', 'info')"
    ),
    # 74. showToast("✓ Đã làm mới danh sách chi nhánh & kho hàng ERP!", "success");
    (
        r'showToast\("✓ Đã làm mới danh sách chi nhánh & kho hàng ERP!", "success"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_lam_moi_danh_sach_chi_nhanh_erp') : '✓ Đã làm mới danh sách chi nhánh & kho hàng ERP!', 'success')"
    ),
    # 75. showToast(`✓ Đã điền sẵn thông tin chi nhánh [${found.detailsStore}] từ Sheet!`, "info");
    (
        r'showToast\(`✓ Đã điền sẵn thông tin chi nhánh \[\$\{found\.detailsStore\}\] từ Sheet!`, "info"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_dien_san_thong_tin_chi_nhanh', { store: found.detailsStore }) : `✓ Đã điền sẵn thông tin chi nhánh [${found.detailsStore}] từ Sheet!`, 'info')"
    ),
    # 76. showToast("Vui lòng nhập Mã Chi Nhánh (Dept Code)!", "warning");
    (
        r'showToast\("Vui lòng nhập Mã Chi Nhánh \(Dept Code\)!", "warning"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('vui_long_nhap_ma_chi_nhanh') : 'Vui lòng nhập Mã Chi Nhánh (Dept Code)!', 'warning')"
    ),
    # 77. showToast("✓ Đã đồng bộ chi nhánh lên Google Sheets thành công!", "success");
    (
        r'showToast\("✓ Đã đồng bộ chi nhánh lên Google Sheets thành công!", "success"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_dong_bo_chi_nhanh_len_sheet') : '✓ Đã đồng bộ chi nhánh lên Google Sheets thành công!', 'success')"
    ),
    # 78. showToast("✓ Đã lưu thông tin chi nhánh / kho hàng thành công!", "success");
    (
        r'showToast\("✓ Đã lưu thông tin chi nhánh \/ kho hàng thành công!", "success"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_luu_thong_tin_chi_nhanh_kho_thanh_cong') : '✓ Đã lưu thông tin chi nhánh / kho hàng thành công!', 'success')"
    ),
    # 79. showToast(`✓ Đã kích hoạt làm việc tại chi nhánh [${selected.name}]!`, "success");
    (
        r'showToast\(`✓ Đã kích hoạt làm việc tại chi nhánh \[\$\{selected\.name\}\]!`, "success"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_kich_hoat_lam_viec_tai_chi_nhanh', { name: selected.name }) : `✓ Đã kích hoạt làm việc tại chi nhánh [${selected.name}]!`, 'success')"
    ),
    # 80. showToast("⚠️ Không thể xóa chi nhánh đang được chọn làm chi nhánh hoạt động!", "error");
    (
        r'showToast\("⚠️ Không thể xóa chi nhánh đang được chọn làm chi nhánh hoạt động!", "error"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('khong_the_xoa_chi_nhanh_hoat_dong') : '⚠️ Không thể xóa chi nhánh đang được chọn làm chi nhánh hoạt động!', 'error')"
    ),
    # 81. confirm(`Bạn có chắc chắn muốn xóa chi nhánh / kho [${b.name}] (${b.code})?`);
    (
        r'confirm\(`Bạn có chắc chắn muốn xóa chi nhánh \/ kho \[\$\{b\.name\}\] \(\$\{b\.code\}\)\?`\)',
        "confirm((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('xac_nhan_xoa_chi_nhanh', { name: b.name, code: b.code }) : `Bạn có chắc chắn muốn xóa chi nhánh / kho [${b.name}] (${b.code})?`)"
    ),
    # 82. showToast("✓ Đã xóa chi nhánh khỏi Google Sheets thành công!", "success");
    (
        r'showToast\("✓ Đã xóa chi nhánh khỏi Google Sheets thành công!", "success"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_xoa_chi_nhanh_khoi_sheet') : '✓ Đã xóa chi nhánh khỏi Google Sheets thành công!', 'success')"
    ),
    # 83. showToast(`✓ Đã xóa chi nhánh [${b.name}] thành công!`, "info");
    (
        r'showToast\(`✓ Đã xóa chi nhánh \[\$\{b\.name\}\] thành công!`, "info"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_xoa_chi_nhanh_thanh_cong', { name: b.name }) : `✓ Đã xóa chi nhánh [${b.name}] thành công!`, 'info')"
    ),
    # 84. showToast("Đang chuẩn bị thư viện xuất Excel...", "info");
    (
        r'showToast\("Đang chuẩn bị thư viện xuất Excel\.\.\.", "info"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('dang_chuan_bi_thu_vien_xuat_excel') : 'Đang chuẩn bị thư viện xuất Excel...', 'info')"
    ),
    # 85. showToast("✓ Đã xuất file Excel danh sách chi nhánh thành công!", "success");
    (
        r'showToast\("✓ Đã xuất file Excel danh sách chi nhánh thành công!", "success"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_xuat_excel_danh_sach_chi_nhanh') : '✓ Đã xuất file Excel danh sách chi nhánh thành công!', 'success')"
    ),
    # 86. showToast("✓ Đã lưu cài đặt kết nối và quy tắc đồng bộ Google Sheets!", "success");
    (
        r'showToast\("✓ Đã lưu cài đặt kết nối và quy tắc đồng bộ Google Sheets!", "success"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_luu_cai_dat_dong_bo_sheets') : '✓ Đã lưu cài đặt kết nối và quy tắc đồng bộ Google Sheets!', 'success')"
    ),
    # 87. showToast("Đang kiểm tra kết nối với Google Drive / Sheets API...", "info");
    (
        r'showToast\("Đang kiểm tra kết nối với Google Drive \/ Sheets API\.\.\.", "info"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('dang_kiem_tra_ket_noi_drive_sheets') : 'Đang kiểm tra kết nối với Google Drive / Sheets API...', 'info')"
    ),
    # 88. showToast(`✓ Kết nối Google Sheets API hoàn hảo! (Độ trễ: ${latency}ms)`, "success");
    (
        r'showToast\(`✓ Kết nối Google Sheets API hoàn hảo! \(Độ trễ: \$\{latency\}ms\)`, "success"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('ket_noi_sheets_api_hoan_hao', { latency: latency }) : `✓ Kết nối Google Sheets API hoàn hảo! (Độ trễ: ${latency}ms)`, 'success')"
    ),
    # 89. showToast("Bắt đầu tiến trình đồng bộ dữ liệu đám mây...", "info");
    (
        r'showToast\("Bắt đầu tiến trình đồng bộ dữ liệu đám mây\.\.\.", "info"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('bat_dau_dong_bo_du_lieu_dam_may') : 'Bắt đầu tiến trình đồng bộ dữ liệu đám mây...', 'info')"
    ),
    # 90. showToast("✓ Đồng bộ dữ liệu Google Sheets thành công hoàn hảo!", "success");
    (
        r'showToast\("✓ Đồng bộ dữ liệu Google Sheets thành công hoàn hảo!", "success"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('dong_bo_sheets_thanh_cong_hoan_hao') : '✓ Đồng bộ dữ liệu Google Sheets thành công hoàn hảo!', 'success')"
    ),
    # 91. showToast(`✓ Đã tạo và tải bản sao lưu hệ thống [${filename}]!`, "success");
    (
        r'showToast\(`✓ Đã tạo và tải bản sao lưu hệ thống \[\$\{filename\}\]!`, "success"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_tao_va_tai_ban_sao_luu', { filename: filename }) : `✓ Đã tạo và tải bản sao lưu hệ thống [${filename}]!`, 'success')"
    ),
    # 93. showToast(`✓ Đã xuất file sao lưu Excel [${filename}] thành công!`, "success");
    (
        r'showToast\(`✓ Đã xuất file sao lưu Excel \[\$\{filename\}\] thành công!`, "success"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_xuat_file_sao_luu_excel', { filename: filename }) : `✓ Đã xuất file sao lưu Excel [${filename}] thành công!`, 'success')"
    ),
    # 94. showToast("✓ Đã lưu Bản Snapshot Nóng vào bộ nhớ trình duyệt!", "success");
    (
        r'showToast\("✓ Đã lưu Bản Snapshot Nóng vào bộ nhớ trình duyệt!", "success"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_luu_snapshot_vao_trinh_duyet') : '✓ Đã lưu Bản Snapshot Nóng vào bộ nhớ trình duyệt!', 'success')"
    ),
    # 95. showToast("Bộ nhớ thiết bị đầy, vui lòng tải file JSON về máy!", "error");
    (
        r'showToast\("Bộ nhớ thiết bị đầy, vui lòng tải file JSON về máy!", "error"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('bo_nho_thiet_bi_day_tai_json') : 'Bộ nhớ thiết bị đầy, vui lòng tải file JSON về máy!', 'error')"
    ),
    # 96. confirm(`Xác nhận phục hồi toàn bộ hệ thống về thời điểm [${s.timestamp}] (${s.name})?`);
    (
        r'confirm\(`Xác nhận phục hồi toàn bộ hệ thống về thời điểm \[\$\{s\.timestamp\}\] \(\$\{s\.name\}\)\?`\)',
        "confirm((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('xac_nhan_phuc_hoi_snapshot', { timestamp: s.timestamp, name: s.name }) : `Xác nhận phục hồi toàn bộ hệ thống về thời điểm [${s.timestamp}] (${s.name})?`)"
    ),
    # 97. showToast(`✓ Đã phục hồi dữ liệu từ bản Snapshot [${s.name}] thành công!`, "success");
    (
        r'showToast\(`✓ Đã phục hồi dữ liệu từ bản Snapshot \[\$\{s\.name\}\] thành công!`, "success"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_phuc_hoi_du_lieu_tu_snapshot', { name: s.name }) : `✓ Đã phục hồi dữ liệu từ bản Snapshot [${s.name}] thành công!`, 'success')"
    ),
    # 98. "Lỗi phục hồi: " + e.message
    (
        r'"Lỗi phục hồi: " \+ e\.message',
        "((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('loi_phuc_hoi_prefix') : 'Lỗi phục hồi: ') + e.message"
    ),
    # 99. showToast("Đã xóa bản snapshot!", "info");
    (
        r'showToast\("Đã xóa bản snapshot!", "info"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_xoa_ban_snapshot') : 'Đã xóa bản snapshot!', 'info')"
    ),
    # 100. showToast("✓ Đã nạp và xác thực file bản sao lưu thành công!", "success");
    (
        r'showToast\("✓ Đã nạp và xác thực file bản sao lưu thành công!", "success"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_nap_va_xac_thuc_ban_sao_luu') : '✓ Đã nạp và xác thực file bản sao lưu thành công!', 'success')"
    ),
    # 101. showToast("File không đúng định dạng JSON bản sao lưu hợp lệ!", "error");
    (
        r'showToast\("File không đúng định dạng JSON bản sao lưu hợp lệ!", "error"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('file_khong_dung_dinh_dang_json_sao_luu') : 'File không đúng định dạng JSON bản sao lưu hợp lệ!', 'error')"
    ),
    # 102. showToast("Vui lòng chọn file bản sao lưu trước!", "error");
    (
        r'showToast\("Vui lòng chọn file bản sao lưu trước!", "error"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('vui_long_chon_file_sao_luu_truoc') : 'Vui lòng chọn file bản sao lưu trước!', 'error')"
    ),
    # 103 & 108. showToast("❌ Mã PIN Quản lý không chính xác!", "error"); / showToast("❌ Mã PIN Quản lý không đúng!", "error");
    (
        r'showToast\("❌ Mã PIN Quản lý không chính xác!", "error"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('ma_pin_quan_ly_khong_chinh_xac') : '❌ Mã PIN Quản lý không chính xác!', 'error')"
    ),
    (
        r'showToast\("❌ Mã PIN Quản lý không đúng!", "error"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('ma_pin_quan_ly_khong_chinh_xac') : '❌ Mã PIN Quản lý không đúng!', 'error')"
    ),
    # 104. showToast("✓ Phục hồi toàn diện dữ liệu hệ thống ERP thành công!", "success");
    (
        r'showToast\("✓ Phục hồi toàn diện dữ liệu hệ thống ERP thành công!", "success"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('phuc_hoi_toan_dien_erp_thanh_cong') : '✓ Phục hồi toàn diện dữ liệu hệ thống ERP thành công!', 'success')"
    ),
    # 105. "Lỗi trong quá trình khôi phục: " + err.message
    (
        r'"Lỗi trong quá trình khôi phục: " \+ err\.message',
        "((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('loi_trong_qua_trinh_khoi_phuc') : 'Lỗi trong quá trình khôi phục: ') + err.message"
    ),
    # 107. showToast("✓ Đã xuất báo cáo Audit Log ra Excel thành công!", "success");
    (
        r'showToast\("✓ Đã xuất báo cáo Audit Log ra Excel thành công!", "success"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_xuat_audit_log_ra_excel') : '✓ Đã xuất báo cáo Audit Log ra Excel thành công!', 'success')"
    ),
    # 109. showToast(`✓ Đã dọn dẹp ${deletedCount} bản ghi log cũ!`, "info");
    (
        r'showToast\(`✓ Đã dọn dẹp \$\{deletedCount\} bản ghi log cũ!`, "info"\)',
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_don_dep_ban_ghi_log_cu', { count: deletedCount }) : `✓ Đã dọn dẹp ${deletedCount} bản ghi log cũ!`, 'info')"
    ),
    # 111. confirmAction(`Bạn có chắc chắn muốn xóa từ khóa [${key}] khỏi từ điển không?`
    (
        r'confirmAction\(`Bạn có chắc chắn muốn xóa từ khóa \[\$\{key\}\] khỏi từ điển không\?`',
        "confirmAction((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('xac_nhan_xoa_tu_khoa_tu_dien', { key: key }) : `Bạn có chắc chắn muốn xóa từ khóa [${key}] khỏi từ điển không?`"
    )
]

applied_count = 0
for pat, repl in repl_list:
    new_content, n = re.subn(pat, repl, content)
    if n > 0:
        content = new_content
        applied_count += n
    else:
        print("PATTERN NOT MATCHED:", ascii(pat[:40]))

with open('js_module_settings.html', 'w', encoding='utf-8') as f:
    f.write(content)

print(f"Patched {applied_count} occurrences in js_module_settings.html")

with open('batch5_settings_keys.json', 'w', encoding='utf-8') as f:
    json.dump(translations, f, ensure_ascii=False, indent=2)

print("Saved batch5_settings_keys.json")

