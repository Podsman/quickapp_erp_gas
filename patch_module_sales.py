# -*- coding: utf-8 -*-
import json, re

with open('js_module_sales.html', 'r', encoding='utf-8') as f:
    content = f.read()

translations = {
    "ho_so_khach_hang_info": {
        "vi": "Hồ sơ khách hàng: {name} ({code})",
        "en": "Customer profile: {name} ({code})",
        "fr": "Profil client : {name} ({code})"
    },
    "vui_long_nhap_day_du_ma_va_ten_khach_hang": {
        "vi": "Vui lòng nhập đầy đủ Mã và Tên khách hàng!",
        "en": "Please enter full customer Code and Name!",
        "fr": "Veuillez saisir le code et le nom complets du client !"
    },
    "loi_luu_khach_hang": {
        "vi": "Lỗi lưu khách hàng.",
        "en": "Error saving customer.",
        "fr": "Erreur lors de l'enregistrement du client."
    },
    "da_luu_thong_tin_khach_hang": {
        "vi": "Đã lưu thông tin khách hàng {code}",
        "en": "Customer information saved {code}",
        "fr": "Informations client enregistrées {code}"
    },
    "vui_long_nhap_so_hop_dong_va_chon_khach_hang": {
        "vi": "Vui lòng nhập Số hợp đồng và chọn Khách hàng!",
        "en": "Please enter Contract Number and select Customer!",
        "fr": "Veuillez saisir le numéro de contrat et sélectionner le client !"
    },
    "loi_luu_hop_dong": {
        "vi": "Lỗi lưu hợp đồng.",
        "en": "Error saving contract.",
        "fr": "Erreur lors de l'enregistrement du contrat."
    },
    "da_luu_hop_dong": {
        "vi": "Đã lưu hợp đồng {no}",
        "en": "Contract saved {no}",
        "fr": "Contrat enregistré {no}"
    },
    "da_xoa_hop_dong": {
        "vi": "Đã xóa hợp đồng {no}",
        "en": "Contract deleted {no}",
        "fr": "Contrat supprimé {no}"
    },
    "da_them_mat_hang": {
        "vi": "Đã thêm: [{code}] {name}",
        "en": "Added: [{code}] {name}",
        "fr": "Ajouté : [{code}] {name}"
    },
    "vui_long_chon_khach_hang_doi_tac": {
        "vi": "Vui lòng chọn Khách hàng đối tác!",
        "en": "Please select Partner Customer!",
        "fr": "Veuillez sélectionner le client partenaire !"
    },
    "vui_long_them_it_nhat_1_dong_mat_hang_trong_don_so": {
        "vi": "Vui lòng thêm ít nhất 1 dòng mặt hàng trong đơn SO!",
        "en": "Please add at least 1 item line in SO order!",
        "fr": "Veuillez ajouter au moins 1 ligne d'article dans la commande SO !"
    },
    "loi_luu_don_hang": {
        "vi": "Lỗi lưu đơn hàng.",
        "en": "Error saving order.",
        "fr": "Erreur lors de l'enregistrement de la commande."
    },
    "da_luu_don_hang_so": {
        "vi": "Đã lưu đơn hàng SO {no}",
        "en": "SO order saved {no}",
        "fr": "Commande SO enregistrée {no}"
    },
    "popup_bi_chan_in": {
        "vi": "Trình duyệt đã chặn popup, vui lòng cho phép popup để in.",
        "en": "Browser blocked popup, please allow popups to print.",
        "fr": "Le navigateur a bloqué la popup, veuillez autoriser les popups pour imprimer."
    },
    "vui_long_chon_khach_va_hang_truoc_khi_xuat_kho": {
        "vi": "Vui lòng chọn khách hàng và mặt hàng trước khi lập phiếu xuất kho!",
        "en": "Please select customer and items before creating delivery note!",
        "fr": "Veuillez sélectionner le client et les articles avant de créer le bon de livraison !"
    },
    "du_lieu_don_hang_san_sang_ke_thua_xuat_kho": {
        "vi": "Dữ liệu đơn hàng {no} đã sẵn sàng kế thừa sang Phiếu Xuất Kho Bán Hàng!",
        "en": "Order data {no} is ready to inherit into Sales Delivery Note!",
        "fr": "Les données de commande {no} sont prêtes à être transférées vers le bon de livraison !"
    },
    "da_cap_nhat_trang_thai_don": {
        "vi": "Đã cập nhật trạng thái đơn {id}",
        "en": "Updated order status {id}",
        "fr": "Statut de commande {id} mis à jour"
    },
    "da_xoa_don_dat_hang": {
        "vi": "Đã xóa đơn đặt hàng {id}",
        "en": "Deleted sales order {id}",
        "fr": "Commande client {id} supprimée"
    },
    "in_phieu_tra_lai_hang_ban": {
        "vi": "In Phiếu trả lại hàng bán {no} Mẫu C41-HD...",
        "en": "Printing Sales Return Slip {no} Form C41-HD...",
        "fr": "Impression du bon de retour {no} Modèle C41-HD..."
    },
    "vui_long_nhap_so_phieu_tra_va_khach_hang": {
        "vi": "Vui lòng nhập Số phiếu trả và Khách hàng!",
        "en": "Please enter Return Slip No and Customer!",
        "fr": "Veuillez saisir le numéro de retour et le client !"
    },
    "da_tao_phieu_tra_hang": {
        "vi": "Đã tạo phiếu trả hàng {no}",
        "en": "Sales return slip created {no}",
        "fr": "Bon de retour {no} créé"
    },
    "tao_lenh_release_xuat_kho": {
        "vi": "Tạo lệnh Release xuất kho cho {no}...",
        "en": "Creating warehouse Release order for {no}...",
        "fr": "Création de l'ordre de sortie pour {no}..."
    },
    "vui_long_dien_du_ma_don_khung_khach_hang_mat_hang": {
        "vi": "Vui lòng điền đủ Mã đơn khung, Khách hàng và Mặt hàng!",
        "en": "Please fill in Blanket Order No, Customer and Items!",
        "fr": "Veuillez remplir le N° de commande cadre, le client et les articles !"
    },
    "da_luu_don_hang_khung": {
        "vi": "Đã lưu đơn hàng khung {no}",
        "en": "Blanket order saved {no}",
        "fr": "Commande cadre enregistrée {no}"
    },
    "gui_thu_nhac_no_doi_tac": {
        "vi": "Gửi thư nhắc nợ đối tác {customer}...",
        "en": "Sending debt reminder to partner {customer}...",
        "fr": "Envoi d'un rappel de dette au partenaire {customer}..."
    },
    "vui_long_nhap_ma_thoa_thuan_va_chon_khach_hang": {
        "vi": "Vui lòng nhập Mã thỏa thuận và chọn Khách hàng!",
        "en": "Please enter Agreement Code and select Customer!",
        "fr": "Veuillez saisir le code d'accord et sélectionner le client !"
    },
    "da_luu_chinh_sach_rebate": {
        "vi": "Đã lưu chính sách rebate {code}",
        "en": "Rebate policy saved {code}",
        "fr": "Politique de remise enregistrée {code}"
    },
    "vui_long_nhap_ten_sieu_thi_va_mat_hang_ky_gui": {
        "vi": "Vui lòng nhập Tên siêu thị và Mặt hàng ký gửi!",
        "en": "Please enter Supermarket Name and Consignment Item!",
        "fr": "Veuillez saisir le nom du supermarché et l'article en consignation !"
    },
    "da_luu_lo_hang_ky_gui_sieu_thi": {
        "vi": "Đã lưu lô hàng ký gửi siêu thị {store}",
        "en": "Supermarket consignment lot saved {store}",
        "fr": "Lot en consignation supermarché enregistré {store}"
    },
    "xuat_credit_memo_cho_ho_so": {
        "vi": "Xuất Credit Memo cho hồ sơ {no}...",
        "en": "Issuing Credit Memo for file {no}...",
        "fr": "Émission de l'avoir pour le dossier {no}..."
    },
    "vui_long_nhap_ma_rma_va_khach_hang": {
        "vi": "Vui lòng nhập Mã RMA và Khách hàng!",
        "en": "Please enter RMA Code and Customer!",
        "fr": "Veuillez saisir le code RMA et le client !"
    },
    "da_luu_ho_so_rma": {
        "vi": "Đã lưu hồ sơ RMA {no}",
        "en": "RMA profile saved {no}",
        "fr": "Dossier RMA enregistré {no}"
    },
    "da_mo_phong_tinh_toan_khuyen_mai_thanh_cong": {
        "vi": "Đã mô phỏng tính toán khuyến mãi thành công!",
        "en": "Promotion calculation simulated successfully!",
        "fr": "Calcul de promotion simulé avec succès !"
    },
    "vui_long_nhap_hoac_quet_ma_barcode_ean": {
        "vi": "Vui lòng nhập hoặc quét mã Barcode EAN!",
        "en": "Please enter or scan EAN Barcode!",
        "fr": "Veuillez saisir ou scanner le code-barres EAN !"
    },
    "barcode_ton_kho_gia_ban": {
        "vi": "Barcode [{barcode}]: Tồn kho: 85 ĐVT • Giá bán niêm yết: 145.000 ₫",
        "en": "Barcode [{barcode}]: Stock: 85 Qty • Listed Price: 145,000 VND",
        "fr": "Code-barres [{barcode}] : Stock : 85 Qté • Prix affiché : 145 000 VND"
    },
    "vui_long_nhap_so_hoa_don_bill_pos": {
        "vi": "Vui lòng nhập Số hóa đơn/bill POS!",
        "en": "Please enter POS Invoice/Bill number!",
        "fr": "Veuillez saisir le numéro de facture/ticket POS !"
    },
    "dang_in_lai_hoa_don_pos_k80": {
        "vi": "Đang in lại hóa đơn POS [{no}] ra máy in nhiệt K80...",
        "en": "Reprinting POS bill [{no}] to K80 thermal printer...",
        "fr": "Réimpression du ticket POS [{no}] sur imprimante thermique K80..."
    },
    "dang_ket_xuat_danh_sach_khach_hang_ra_file_excel": {
        "vi": "Đang kết xuất danh sách khách hàng ra file Excel...",
        "en": "Exporting customer list to Excel file...",
        "fr": "Exportation de la liste des clients vers Excel..."
    },
    "xuat_excel_thanh_cong": {
        "vi": "Xuất Excel thành công!",
        "en": "Excel exported successfully!",
        "fr": "Export Excel réussi !"
    },
    "dang_ket_xuat_danh_sach_don_hang_so_ra_file_excel": {
        "vi": "Đang kết xuất danh sách đơn hàng SO ra file Excel...",
        "en": "Exporting SO order list to Excel file...",
        "fr": "Exportation de la liste des commandes SO vers Excel..."
    },
    "popup_bi_chan_in_hop_dong": {
        "vi": "Trình duyệt đã chặn popup, vui lòng cho phép để in hợp đồng!",
        "en": "Browser blocked popup, please allow popups to print contract!",
        "fr": "Le navigateur a bloqué la popup, veuillez autoriser les popups pour imprimer le contrat !"
    }
}

replacements = [
    # 1. showToast('Hồ sơ khách hàng: ${c.name} (${c.code})', 'info');
    (
        r"showToast\('Hồ sơ khách hàng: \${c\.name} \(\${c\.code}\)', 'info'\)",
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('ho_so_khach_hang_info', { name: `${c.name}`, code: `${c.code}` }) : `Hồ sơ khách hàng: ${c.name} (${c.code})`, 'info')"
    ),
    # 28. showToast('In Phiếu trả lại hàng bán ${r.returnNo} Mẫu C41-HD...', 'info');
    (
        r"showToast\('In Phiếu trả lại hàng bán \${r\.returnNo} Mẫu C41-HD\.\.\.', 'info'\)",
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('in_phieu_tra_lai_hang_ban', { no: `${r.returnNo}` }) : `In Phiếu trả lại hàng bán ${r.returnNo} Mẫu C41-HD...`, 'info')"
    ),
    # 32. showToast('Tạo lệnh Release xuất kho cho ${b.boNo}...', 'success');
    (
        r"showToast\('Tạo lệnh Release xuất kho cho \${b\.boNo}\.\.\.', 'success'\)",
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('tao_lenh_release_xuat_kho', { no: `${b.boNo}` }) : `Tạo lệnh Release xuất kho cho ${b.boNo}...`, 'success')"
    ),
    # 36. showToast('Gửi thư nhắc nợ đối tác ${a.customer}...', 'info');
    (
        r"showToast\('Gửi thư nhắc nợ đối tác \${a\.customer}\.\.\.', 'info'\)",
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('gui_thu_nhac_no_doi_tac', { customer: `${a.customer}` }) : `Gửi thư nhắc nợ đối tác ${a.customer}...`, 'info')"
    ),
    # 43. showToast('Xuất Credit Memo cho hồ sơ ${r.rmaNo}...', 'success');
    (
        r"showToast\('Xuất Credit Memo cho hồ sơ \${r\.rmaNo}\.\.\.', 'success'\)",
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('xuat_credit_memo_cho_ho_so', { no: `${r.rmaNo}` }) : `Xuất Credit Memo cho hồ sơ ${r.rmaNo}...`, 'success')"
    ),
    # 2. showToast('Vui lòng nhập đầy đủ Mã và Tên khách hàng!', 'error');
    (
        r"showToast\('Vui lòng nhập đầy đủ Mã và Tên khách hàng!', 'error'\)",
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('vui_long_nhap_day_du_ma_va_ten_khach_hang') : 'Vui lòng nhập đầy đủ Mã và Tên khách hàng!', 'error')"
    ),
    # 4. res?.message || 'Lỗi lưu khách hàng.'
    (
        r"res\?\.message \|\| 'Lỗi lưu khách hàng\.'",
        "res?.message || ((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('loi_luu_khach_hang') : 'Lỗi lưu khách hàng.')"
    ),
    # 6. showToast('Đã lưu thông tin khách hàng ' + code, 'success');
    (
        r"showToast\('Đã lưu thông tin khách hàng ' \+ code, 'success'\)",
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_luu_thong_tin_khach_hang', { code: code }) : 'Đã lưu thông tin khách hàng ' + code, 'success')"
    ),
    # 7. showToast('Vui lòng nhập Số hợp đồng và chọn Khách hàng!', 'error');
    (
        r"showToast\('Vui lòng nhập Số hợp đồng và chọn Khách hàng!', 'error'\)",
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('vui_long_nhap_so_hop_dong_va_chon_khach_hang') : 'Vui lòng nhập Số hợp đồng và chọn Khách hàng!', 'error')"
    ),
    # 9. res?.message || 'Lỗi lưu hợp đồng.'
    (
        r"res\?\.message \|\| 'Lỗi lưu hợp đồng\.'",
        "res?.message || ((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('loi_luu_hop_dong') : 'Lỗi lưu hợp đồng.')"
    ),
    # 11. showToast('Đã lưu hợp đồng ' + no, 'success');
    (
        r"showToast\('Đã lưu hợp đồng ' \+ no, 'success'\)",
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_luu_hop_dong', { no: no }) : 'Đã lưu hợp đồng ' + no, 'success')"
    ),
    # 13. showToast('Đã xóa hợp đồng ' + contractNo, 'info');
    (
        r"showToast\('Đã xóa hợp đồng ' \+ contractNo, 'info'\)",
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_xoa_hop_dong', { no: contractNo }) : 'Đã xóa hợp đồng ' + contractNo, 'info')"
    ),
    # 14. showToast(`Đã thêm: [${code}] ${name}`, 'success');
    (
        r"showToast\(`Đã thêm: \[\${code}\] \${name}`, 'success'\)",
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_them_mat_hang', { code: code, name: name }) : `Đã thêm: [${code}] ${name}`, 'success')"
    ),
    # 15. showToast('Vui lòng chọn Khách hàng đối tác!', 'error');
    (
        r"showToast\('Vui lòng chọn Khách hàng đối tác!', 'error'\)",
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('vui_long_chon_khach_hang_doi_tac') : 'Vui lòng chọn Khách hàng đối tác!', 'error')"
    ),
    # 16. showToast('Vui lòng thêm ít nhất 1 dòng mặt hàng trong đơn SO!', 'error');
    (
        r"showToast\('Vui lòng thêm ít nhất 1 dòng mặt hàng trong đơn SO!', 'error'\)",
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('vui_long_them_it_nhat_1_dong_mat_hang_trong_don_so') : 'Vui lòng thêm ít nhất 1 dòng mặt hàng trong đơn SO!', 'error')"
    ),
    # 18. res?.message || 'Lỗi lưu đơn hàng.'
    (
        r"res\?\.message \|\| 'Lỗi lưu đơn hàng\.'",
        "res?.message || ((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('loi_luu_don_hang') : 'Lỗi lưu đơn hàng.')"
    ),
    # 20. showToast('Đã lưu đơn hàng SO ' + soNo, 'success');
    (
        r"showToast\('Đã lưu đơn hàng SO ' \+ soNo, 'success'\)",
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_luu_don_hang_so', { no: soNo }) : 'Đã lưu đơn hàng SO ' + soNo, 'success')"
    ),
    # 21. showToast('Trình duyệt đã chặn popup, vui lòng cho phép popup để in.', 'warning');
    (
        r"showToast\('Trình duyệt đã chặn popup, vui lòng cho phép popup để in\.', 'warning'\)",
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('popup_bi_chan_in') : 'Trình duyệt đã chặn popup, vui lòng cho phép popup để in.', 'warning')"
    ),
    # 22. showToast('Vui lòng chọn khách hàng và mặt hàng trước khi lập phiếu xuất kho!', 'warning');
    (
        r"showToast\('Vui lòng chọn khách hàng và mặt hàng trước khi lập phiếu xuất kho!', 'warning'\)",
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('vui_long_chon_khach_va_hang_truoc_khi_xuat_kho') : 'Vui lòng chọn khách hàng và mặt hàng trước khi lập phiếu xuất kho!', 'warning')"
    ),
    # 23. showToast(`Dữ liệu đơn hàng ${soNo} đã sẵn sàng kế thừa sang Phiếu Xuất Kho Bán Hàng!`, 'success');
    (
        r"showToast\(`Dữ liệu đơn hàng \${soNo} đã sẵn sàng kế thừa sang Phiếu Xuất Kho Bán Hàng!`, 'success'\)",
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('du_lieu_don_hang_san_sang_ke_thua_xuat_kho', { no: soNo }) : `Dữ liệu đơn hàng ${soNo} đã sẵn sàng kế thừa sang Phiếu Xuất Kho Bán Hàng!`, 'success')"
    ),
    # 25. showToast('Đã cập nhật trạng thái đơn ' + orderId, 'info');
    (
        r"showToast\('Đã cập nhật trạng thái đơn ' \+ orderId, 'info'\)",
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_cap_nhat_trang_thai_don', { id: orderId }) : 'Đã cập nhật trạng thái đơn ' + orderId, 'info')"
    ),
    # 27. showToast('Đã xóa đơn đặt hàng ' + orderId, 'info');
    (
        r"showToast\('Đã xóa đơn đặt hàng ' \+ orderId, 'info'\)",
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_xoa_don_dat_hang', { id: orderId }) : 'Đã xóa đơn đặt hàng ' + orderId, 'info')"
    ),
    # 28. showToast(`In Phiếu trả lại hàng bán ${r.returnNo} Mẫu C41-HD...`, 'info');
    (
        r"showToast\(`In Phiếu trả lại hàng bán \${r\.returnNo} Mẫu C41-HD\.\.\.`, 'info'\)",
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('in_phieu_tra_lai_hang_ban', { no: r.returnNo }) : `In Phiếu trả lại hàng bán ${r.returnNo} Mẫu C41-HD...`, 'info')"
    ),
    # 29. showToast('Vui lòng nhập Số phiếu trả và Khách hàng!', 'error');
    (
        r"showToast\('Vui lòng nhập Số phiếu trả và Khách hàng!', 'error'\)",
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('vui_long_nhap_so_phieu_tra_va_khach_hang') : 'Vui lòng nhập Số phiếu trả và Khách hàng!', 'error')"
    ),
    # 31. showToast('Đã tạo phiếu trả hàng ' + no, 'success');
    (
        r"showToast\('Đã tạo phiếu trả hàng ' \+ no, 'success'\)",
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_tao_phieu_tra_hang', { no: no }) : 'Đã tạo phiếu trả hàng ' + no, 'success')"
    ),
    # 32. showToast(`Tạo lệnh Release xuất kho cho ${b.boNo}...`, 'success');
    (
        r"showToast\(`Tạo lệnh Release xuất kho cho \${b\.boNo}\.\.\.`, 'success'\)",
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('tao_lenh_release_xuat_kho', { no: b.boNo }) : `Tạo lệnh Release xuất kho cho ${b.boNo}...`, 'success')"
    ),
    # 33. showToast('Vui lòng điền đủ Mã đơn khung, Khách hàng và Mặt hàng!', 'error');
    (
        r"showToast\('Vui lòng điền đủ Mã đơn khung, Khách hàng và Mặt hàng!', 'error'\)",
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('vui_long_dien_du_ma_don_khung_khach_hang_mat_hang') : 'Vui lòng điền đủ Mã đơn khung, Khách hàng và Mặt hàng!', 'error')"
    ),
    # 35. showToast('Đã lưu đơn hàng khung ' + boNo, 'success');
    (
        r"showToast\('Đã lưu đơn hàng khung ' \+ boNo, 'success'\)",
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_luu_don_hang_khung', { no: boNo }) : 'Đã lưu đơn hàng khung ' + boNo, 'success')"
    ),
    # 36. showToast(`Gửi thư nhắc nợ đối tác ${a.customer}...`, 'info');
    (
        r"showToast\(`Gửi thư nhắc nợ đối tác \${a\.customer}\.\.\.`, 'info'\)",
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('gui_thu_nhac_no_doi_tac', { customer: a.customer }) : `Gửi thư nhắc nợ đối tác ${a.customer}...`, 'info')"
    ),
    # 37. showToast('Vui lòng nhập Mã thỏa thuận và chọn Khách hàng!', 'error');
    (
        r"showToast\('Vui lòng nhập Mã thỏa thuận và chọn Khách hàng!', 'error'\)",
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('vui_long_nhap_ma_thoa_thuan_va_chon_khach_hang') : 'Vui lòng nhập Mã thỏa thuận và chọn Khách hàng!', 'error')"
    ),
    # 39. showToast('Đã lưu chính sách rebate ' + code, 'success');
    (
        r"showToast\('Đã lưu chính sách rebate ' \+ code, 'success'\)",
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_luu_chinh_sach_rebate', { code: code }) : 'Đã lưu chính sách rebate ' + code, 'success')"
    ),
    # 40. showToast('Vui lòng nhập Tên siêu thị và Mặt hàng ký gửi!', 'error');
    (
        r"showToast\('Vui lòng nhập Tên siêu thị và Mặt hàng ký gửi!', 'error'\)",
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('vui_long_nhap_ten_sieu_thi_va_mat_hang_ky_gui') : 'Vui lòng nhập Tên siêu thị và Mặt hàng ký gửi!', 'error')"
    ),
    # 42. showToast('Đã lưu lô hàng ký gửi siêu thị ' + store, 'success');
    (
        r"showToast\('Đã lưu lô hàng ký gửi siêu thị ' \+ store, 'success'\)",
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_luu_lo_hang_ky_gui_sieu_thi', { store: store }) : 'Đã lưu lô hàng ký gửi siêu thị ' + store, 'success')"
    ),
    # 43. showToast(`Xuất Credit Memo cho hồ sơ ${r.rmaNo}...`, 'success');
    (
        r"showToast\(`Xuất Credit Memo cho hồ sơ \${r\.rmaNo}\.\.\.`, 'success'\)",
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('xuat_credit_memo_cho_ho_so', { no: r.rmaNo }) : `Xuất Credit Memo cho hồ sơ ${r.rmaNo}...`, 'success')"
    ),
    # 44. showToast('Vui lòng nhập Mã RMA và Khách hàng!', 'error');
    (
        r"showToast\('Vui lòng nhập Mã RMA và Khách hàng!', 'error'\)",
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('vui_long_nhap_ma_rma_va_khach_hang') : 'Vui lòng nhập Mã RMA và Khách hàng!', 'error')"
    ),
    # 46. showToast('Đã lưu hồ sơ RMA ' + rmaNo, 'success');
    (
        r"showToast\('Đã lưu hồ sơ RMA ' \+ rmaNo, 'success'\)",
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_luu_ho_so_rma', { no: rmaNo }) : 'Đã lưu hồ sơ RMA ' + rmaNo, 'success')"
    ),
    # 47. showToast('Đã mô phỏng tính toán khuyến mãi thành công!', 'success');
    (
        r"showToast\('Đã mô phỏng tính toán khuyến mãi thành công!', 'success'\)",
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('da_mo_phong_tinh_toan_khuyen_mai_thanh_cong') : 'Đã mô phỏng tính toán khuyến mãi thành công!', 'success')"
    ),
    # 48. showToast('Vui lòng nhập hoặc quét mã Barcode EAN!', 'error');
    (
        r"showToast\('Vui lòng nhập hoặc quét mã Barcode EAN!', 'error'\)",
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('vui_long_nhap_hoac_quet_ma_barcode_ean') : 'Vui lòng nhập hoặc quét mã Barcode EAN!', 'error')"
    ),
    # 49. showToast(`Barcode [${barcode}]: Tồn kho: 85 ĐVT • Giá bán niêm yết: 145.000 ₫`, 'success');
    (
        r"showToast\(`Barcode \[\${barcode}\]: Tồn kho: 85 ĐVT • Giá bán niêm yết: 145\.000 ₫`, 'success'\)",
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('barcode_ton_kho_gia_ban', { barcode: barcode }) : `Barcode [${barcode}]: Tồn kho: 85 ĐVT • Giá bán niêm yết: 145.000 ₫`, 'success')"
    ),
    # 50. showToast('Vui lòng nhập Số hóa đơn/bill POS!', 'error');
    (
        r"showToast\('Vui lòng nhập Số hóa đơn/bill POS!', 'error'\)",
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('vui_long_nhap_so_hoa_don_bill_pos') : 'Vui lòng nhập Số hóa đơn/bill POS!', 'error')"
    ),
    # 51. showToast(`Đang in lại hóa đơn POS [${billNo}] ra máy in nhiệt K80...`, 'info');
    (
        r"showToast\(`Đang in lại hóa đơn POS \[\${billNo}\] ra máy in nhiệt K80\.\.\.`, 'info'\)",
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('dang_in_lai_hoa_don_pos_k80', { no: billNo }) : `Đang in lại hóa đơn POS [${billNo}] ra máy in nhiệt K80...`, 'info')"
    ),
    # 52. showToast('Đang kết xuất danh sách khách hàng ra file Excel...', 'info');
    (
        r"showToast\('Đang kết xuất danh sách khách hàng ra file Excel\.\.\.', 'info'\)",
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('dang_ket_xuat_danh_sach_khach_hang_ra_file_excel') : 'Đang kết xuất danh sách khách hàng ra file Excel...', 'info')"
    ),
    # 53. showToast('Xuất Excel thành công!', 'success');
    (
        r"showToast\('Xuất Excel thành công!', 'success'\)",
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('xuat_excel_thanh_cong') : 'Xuất Excel thành công!', 'success')"
    ),
    # 54. showToast('Đang kết xuất danh sách đơn hàng SO ra file Excel...', 'info');
    (
        r"showToast\('Đang kết xuất danh sách đơn hàng SO ra file Excel\.\.\.', 'info'\)",
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('dang_ket_xuat_danh_sach_don_hang_so_ra_file_excel') : 'Đang kết xuất danh sách đơn hàng SO ra file Excel...', 'info')"
    ),
    # 56. showToast('Trình duyệt đã chặn popup, vui lòng cho phép để in hợp đồng!', 'error');
    (
        r"showToast\('Trình duyệt đã chặn popup, vui lòng cho phép để in hợp đồng!', 'error'\)",
        "showToast((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('popup_bi_chan_in_hop_dong') : 'Trình duyệt đã chặn popup, vui lòng cho phép để in hợp đồng!', 'error')"
    )
]

applied_count = 0
for pat, repl in replacements:
    new_content, n = re.subn(pat, repl, content)
    if n > 0:
        content = new_content
        applied_count += n
    else:
        print("PATTERN NOT MATCHED:", ascii(pat[:40]))

with open('js_module_sales.html', 'w', encoding='utf-8') as f:
    f.write(content)

print(f"Patched {applied_count} occurrences in js_module_sales.html")

# Save translations to batch5_sales_keys.json
with open('batch5_sales_keys.json', 'w', encoding='utf-8') as f:
    json.dump(translations, f, ensure_ascii=False, indent=2)

print("Saved batch5_sales_keys.json")
