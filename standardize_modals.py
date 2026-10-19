import re

with open('view_retail_pos.html', 'r', encoding='utf-8') as f:
    content = f.read()

# 1. Standardize Modal Headers and Structure for Modals 1-15
# Replace Manager Pin Header
content = re.sub(
    r'<div class="rpos-modal-header bg-slate-900">\s*<div class="rpos-modal-title">\s*<i class="fa-solid fa-shield-halved text-emerald-400"></i>\s*<span>Phê Duyệt Quản Lý \(Manager Override\)</span>\s*</div>\s*<button onclick="closeRposModal\(\'rposManagerPinModal\'\)" class="text-slate-400 hover:text-white">\s*<i class="fa-solid fa-xmark"></i>\s*</button>\s*</div>',
    '''<div class="rpos-modal-header bg-white pb-3 border-b border-slate-100">
                <div class="flex items-center gap-3">
                    <div class="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center justify-center text-lg">
                        <i class="fa-solid fa-shield-halved"></i>
                    </div>
                    <div>
                        <h3 class="font-black text-slate-800 text-sm">PHÊ DUYỆT QUẢN LÝ (MANAGER OVERRIDE)</h3>
                        <p class="text-[11px] text-slate-500">Xác thực quyền quản trị bằng mã PIN bảo mật</p>
                    </div>
                </div>
                <button type="button" onclick="closeRposModal('rposManagerPinModal')" class="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center transition">
                    <i class="fa-solid fa-xmark"></i>
                </button>
            </div>''',
    content
)

# Replace Held Orders Header
content = re.sub(
    r'<div class="rpos-modal-header bg-\[#365314\]">\s*<div class="rpos-modal-title">\s*<i class="fa-solid fa-clock-rotate-left text-emerald-300"></i>\s*<span>Danh Sách Đơn Hàng Tạm Hoãn \(Chi nhánh: <span id="rposHeldStoreCode">RGSHN</span>\)</span>\s*</div>\s*<button onclick="closeRposModal\(\'rposHeldOrdersModal\'\)" class="text-slate-300 hover:text-white">\s*<i class="fa-solid fa-xmark"></i>\s*</button>\s*</div>',
    '''<div class="rpos-modal-header bg-white pb-3 border-b border-slate-100">
                <div class="flex items-center gap-3">
                    <div class="w-10 h-10 rounded-xl bg-purple-50 text-purple-700 border border-purple-200 flex items-center justify-center text-lg">
                        <i class="fa-solid fa-clock-rotate-left"></i>
                    </div>
                    <div>
                        <h3 class="font-black text-slate-800 text-sm">DANH SÁCH ĐƠN HÀNG TẠM HOÃN (HOLD BILLS)</h3>
                        <p class="text-[11px] text-slate-500">Chi nhánh: <span id="rposHeldStoreCode" class="font-bold text-slate-700">RGSHN</span> • Quản lý các bill tạm giữ</p>
                    </div>
                </div>
                <button type="button" onclick="closeRposModal('rposHeldOrdersModal')" class="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center transition">
                    <i class="fa-solid fa-xmark"></i>
                </button>
            </div>''',
    content
)

# Replace Receipt Header
content = re.sub(
    r'<div class="rpos-modal-header bg-\[#064e3b\]">\s*<div class="rpos-modal-title">\s*<i class="fa-solid fa-receipt text-emerald-300"></i>\s*<span>Hóa Đơn Bán Lẻ Siêu Thị \(K80 Receipt\)</span>\s*</div>\s*<button onclick="closeRposModal\(\'rposReceiptModal\'\)" class="text-slate-300 hover:text-white">\s*<i class="fa-solid fa-xmark"></i>\s*</button>\s*</div>',
    '''<div class="rpos-modal-header bg-white pb-3 border-b border-slate-100">
                <div class="flex items-center gap-3">
                    <div class="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center justify-center text-lg">
                        <i class="fa-solid fa-receipt"></i>
                    </div>
                    <div>
                        <h3 class="font-black text-slate-800 text-sm">HÓA ĐƠN BÁN LẺ SIÊU THỊ (K80 RECEIPT)</h3>
                        <p class="text-[11px] text-slate-500">Xem trước hóa đơn nhiệt chuẩn ERP & mã QR tra cứu</p>
                    </div>
                </div>
                <button type="button" onclick="closeRposModal('rposReceiptModal')" class="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center transition">
                    <i class="fa-solid fa-xmark"></i>
                </button>
            </div>''',
    content
)

# Fix Customer Modal (Close properly + Clean Header)
old_cust = re.search(r'(<!-- 4\. CUSTOMER MODAL -->.*?<input type="text" id="rposCustModalSearch"[^>]*>)(.*?)(<!-- ===+?\s*MODULE 1)', content, re.DOTALL)
if old_cust:
    fixed_cust_block = '''<!-- 4. CUSTOMER MODAL -->
    <div id="rposCustomerModal" class="rpos-modal-overlay">
        <div class="rpos-modal-box" style="max-width: 500px;">
            <div class="rpos-modal-header bg-white pb-3 border-b border-slate-100">
                <div class="flex items-center gap-3">
                    <div class="w-10 h-10 rounded-xl bg-teal-50 text-teal-700 border border-teal-200 flex items-center justify-center text-lg">
                        <i class="fa-solid fa-users"></i>
                    </div>
                    <div>
                        <h3 class="font-black text-slate-800 text-sm">QUẢN LÝ KHÁCH HÀNG & THẺ THÀNH VIÊN</h3>
                        <p class="text-[11px] text-slate-500">Tra cứu tích điểm, hạng thẻ Loyalty & thông tin liên hệ</p>
                    </div>
                </div>
                <button type="button" onclick="closeRposModal('rposCustomerModal')" class="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center transition">
                    <i class="fa-solid fa-xmark"></i>
                </button>
            </div>
            <div class="rpos-modal-body space-y-3">
                <input type="text" id="rposCustModalSearch" class="w-full p-2.5 border border-slate-300 rounded-xl text-xs bg-white text-slate-800 outline-none focus:border-teal-600"
                    placeholder="Nhập tên khách hàng, số điện thoại hoặc mã thẻ VIP..."
                    oninput="rposFilterCustomerList(this.value)">
                <div id="rposCustModalList" class="space-y-2 max-h-[300px] overflow-y-auto"></div>
            </div>
            <div class="rpos-modal-footer">
                <button type="button" onclick="closeRposModal('rposCustomerModal')" class="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs transition">Đóng</button>
            </div>
        </div>
    </div>\n\n    '''
    content = content[:old_cust.start()] + fixed_cust_block + old_cust.group(3) + content[old_cust.end():]

# Replace VAT E-Invoice Header
content = re.sub(
    r'<div class="rpos-modal-header bg-\[#831843\]">\s*<div class="rpos-modal-title">\s*<i class="fa-solid fa-file-invoice-dollar text-amber-300"></i>\s*<span>XUẤT HÓA ĐƠN ĐIỆN TỬ VAT TỪ MÁY TÍNH TIỀN \(NĐ 123/2020/NĐ-CP & TT 78/2021/TT-BTC\)</span>\s*</div>\s*<button onclick="closeRposModal\(\'rposVatInvoiceModal\'\)" class="text-slate-300 hover:text-white">\s*<i class="fa-solid fa-xmark"></i>\s*</button>\s*</div>',
    '''<div class="rpos-modal-header bg-white pb-3 border-b border-slate-100">
                <div class="flex items-center gap-3">
                    <div class="w-10 h-10 rounded-xl bg-rose-50 text-rose-700 border border-rose-200 flex items-center justify-center text-lg">
                        <i class="fa-solid fa-file-invoice-dollar"></i>
                    </div>
                    <div>
                        <h3 class="font-black text-slate-800 text-sm">XUẤT HÓA ĐƠN ĐIỆN TỬ VAT TỪ MÁY TÍNH TIỀN</h3>
                        <p class="text-[11px] text-slate-500">Nghị định 123/2020/NĐ-CP & Thông tư 78/2021/TT-BTC • Có mã của CQT</p>
                    </div>
                </div>
                <button type="button" onclick="closeRposModal('rposVatInvoiceModal')" class="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center transition">
                    <i class="fa-solid fa-xmark"></i>
                </button>
            </div>''',
    content
)

# Replace Order Note Header
content = re.sub(
    r'<div class="rpos-modal-header bg-\[#78350f\]">\s*<div class="rpos-modal-title">\s*<i class="fa-regular fa-comment-dots text-amber-300"></i>\s*<span>GHI CHÚ HÓA ĐƠN & GIAO HÀNG / BẾP</span>\s*</div>\s*<button onclick="closeRposModal\(\'rposOrderNoteModal\'\)" class="text-slate-300 hover:text-white">\s*<i class="fa-solid fa-xmark"></i>\s*</button>\s*</div>',
    '''<div class="rpos-modal-header bg-white pb-3 border-b border-slate-100">
                <div class="flex items-center gap-3">
                    <div class="w-10 h-10 rounded-xl bg-amber-50 text-amber-700 border border-amber-200 flex items-center justify-center text-lg">
                        <i class="fa-regular fa-comment-dots"></i>
                    </div>
                    <div>
                        <h3 class="font-black text-slate-800 text-sm">GHI CHÚ HÓA ĐƠN & GIAO HÀNG / BẾP</h3>
                        <p class="text-[11px] text-slate-500">Ghi chú lưu ý pha chế, đóng gói giỏ quà hoặc hướng dẫn giao hàng</p>
                    </div>
                </div>
                <button type="button" onclick="closeRposModal('rposOrderNoteModal')" class="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center transition">
                    <i class="fa-solid fa-xmark"></i>
                </button>
            </div>''',
    content
)

# Replace Draft Bill Header
content = re.sub(
    r'<div class="rpos-modal-header bg-slate-800">\s*<div class="rpos-modal-title">\s*<i class="fa-regular fa-file-lines text-amber-400"></i>\s*<span>PHIẾU TẠM TÍNH \(PRE-CHECK BILL\)</span>\s*</div>\s*<button onclick="closeRposModal\(\'rposDraftBillModal\'\)" class="text-slate-400 hover:text-white">\s*<i class="fa-solid fa-xmark"></i>\s*</button>\s*</div>',
    '''<div class="rpos-modal-header bg-white pb-3 border-b border-slate-100">
                <div class="flex items-center gap-3">
                    <div class="w-10 h-10 rounded-xl bg-slate-100 text-slate-700 border border-slate-200 flex items-center justify-center text-lg">
                        <i class="fa-regular fa-file-lines"></i>
                    </div>
                    <div>
                        <h3 class="font-black text-slate-800 text-sm">PHIẾU TẠM TÍNH (PRE-CHECK BILL)</h3>
                        <p class="text-[11px] text-slate-500">Xem trước danh sách món và số tiền cho khách đối soát trước khi chốt hóa đơn</p>
                    </div>
                </div>
                <button type="button" onclick="closeRposModal('rposDraftBillModal')" class="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center transition">
                    <i class="fa-solid fa-xmark"></i>
                </button>
            </div>''',
    content
)

# Replace Return Goods Header
content = re.sub(
    r'<div class="rpos-modal-header bg-\[#991b1b\]">\s*<div class="rpos-modal-title">\s*<i class="fa-solid fa-rotate-left text-amber-300"></i>\s*<span>TIẾP NHẬN ĐỔI TRẢ HÀNG & THU HỒI TỒN KHO</span>\s*</div>\s*<button onclick="closeRposModal\(\'rposReturnGoodsModal\'\)" class="text-slate-300 hover:text-white">\s*<i class="fa-solid fa-xmark"></i>\s*</button>\s*</div>',
    '''<div class="rpos-modal-header bg-white pb-3 border-b border-slate-100">
                <div class="flex items-center gap-3">
                    <div class="w-10 h-10 rounded-xl bg-rose-50 text-rose-700 border border-rose-200 flex items-center justify-center text-lg">
                        <i class="fa-solid fa-rotate-left"></i>
                    </div>
                    <div>
                        <h3 class="font-black text-slate-800 text-sm">TIẾP NHẬN ĐỔI TRẢ HÀNG & THU HỒI TỒN KHO</h3>
                        <p class="text-[11px] text-slate-500">Tra cứu hóa đơn gốc, chọn dòng hàng trả và tính tiền hoàn lại</p>
                    </div>
                </div>
                <button type="button" onclick="closeRposModal('rposReturnGoodsModal')" class="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center transition">
                    <i class="fa-solid fa-xmark"></i>
                </button>
            </div>''',
    content
)

# Replace Split Bill Header
content = re.sub(
    r'<div class="rpos-modal-header bg-\[#78350f\]">\s*<div class="rpos-modal-title">\s*<i class="fa-solid fa-table-columns text-amber-300"></i>\s*<span>TÁCH HÓA ĐƠN BÁN LẺ \(SPLIT BILL\)</span>\s*</div>\s*<button onclick="closeRposModal\(\'rposSplitBillModal\'\)" class="text-slate-300 hover:text-white">\s*<i class="fa-solid fa-xmark"></i>\s*</button>\s*</div>',
    '''<div class="rpos-modal-header bg-white pb-3 border-b border-slate-100">
                <div class="flex items-center gap-3">
                    <div class="w-10 h-10 rounded-xl bg-amber-50 text-amber-700 border border-amber-200 flex items-center justify-center text-lg">
                        <i class="fa-solid fa-table-columns"></i>
                    </div>
                    <div>
                        <h3 class="font-black text-slate-800 text-sm">TÁCH HÓA ĐƠN BÁN LẺ (SPLIT BILL)</h3>
                        <p class="text-[11px] text-slate-500">Chia nhỏ đơn hàng hiện tại thành 2 hóa đơn riêng biệt</p>
                    </div>
                </div>
                <button type="button" onclick="closeRposModal('rposSplitBillModal')" class="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center transition">
                    <i class="fa-solid fa-xmark"></i>
                </button>
            </div>''',
    content
)

# Fix Merge Bill Modal
old_merge = re.search(r'(<!-- 10\. MERGE BILL MODAL -->.*?<div id="rposMergeBillModal".*?)(<!-- ===+?\s*MODULE 2)', content, re.DOTALL)
if old_merge:
    fixed_merge_block = '''<!-- 10. MERGE BILL MODAL -->
    <div id="rposMergeBillModal" class="rpos-modal-overlay">
        <div class="rpos-modal-box" style="max-width: 640px;">
            <div class="rpos-modal-header bg-white pb-3 border-b border-slate-100">
                <div class="flex items-center gap-3">
                    <div class="w-10 h-10 rounded-xl bg-amber-50 text-amber-700 border border-amber-200 flex items-center justify-center text-lg">
                        <i class="fa-solid fa-code-merge"></i>
                    </div>
                    <div>
                        <h3 class="font-black text-slate-800 text-sm">GỘP HÓA ĐƠN BÁN LẺ (MERGE BILLS)</h3>
                        <p class="text-[11px] text-slate-500">Gộp nhiều đơn tạm hoãn hoặc hóa đơn bàn thành 1 đơn duy nhất</p>
                    </div>
                </div>
                <button type="button" onclick="closeRposModal('rposMergeBillModal')" class="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center transition">
                    <i class="fa-solid fa-xmark"></i>
                </button>
            </div>
            <div class="rpos-modal-body space-y-3 text-xs">
                <p class="text-slate-500">Chọn các hóa đơn tạm giữ cần gộp vào đơn hiện tại:</p>
                <div id="rposMergeBillsList" class="space-y-2 max-h-[260px] overflow-y-auto border border-slate-200 rounded-xl p-2 bg-slate-50">
                    <div class="p-3 bg-white border border-slate-200 rounded-lg flex items-center justify-between">
                        <label class="flex items-center gap-2 cursor-pointer">
                            <input type="checkbox" class="accent-purple-600 rounded">
                            <div>
                                <span class="font-bold text-slate-800">HOLD-RGSHN-001 (Bàn 04 - Khách VIP)</span>
                                <div class="text-[11px] text-slate-500">3 sản phẩm • Lưu lúc: 09:15</div>
                            </div>
                        </label>
                        <span class="font-bold text-slate-900">365.000 đ</span>
                    </div>
                </div>
            </div>
            <div class="rpos-modal-footer">
                <button type="button" onclick="closeRposModal('rposMergeBillModal')" class="px-4 py-2 bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 font-bold rounded-xl text-xs transition">Hủy bỏ</button>
                <button type="button" onclick="rposConfirmMergeBill()" class="px-5 py-2 bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-xl text-xs shadow-md transition">
                    <i class="fa-solid fa-check mr-1"></i> Xác nhận gộp đơn
                </button>
            </div>
        </div>
    </div>\n\n    '''
    content = content[:old_merge.start()] + fixed_merge_block + old_merge.group(2) + content[old_merge.end():]

# Replace Line Discount Header
content = re.sub(
    r'<div class="rpos-modal-header bg-\[#0284c7\]">\s*<div class="rpos-modal-title">\s*<i class="fa-solid fa-percent text-amber-300"></i>\s*<span>GIẢM GIÁ DÒNG SẢN PHẨM \(LINE DISCOUNT\)</span>\s*</div>\s*<button onclick="closeRposModal\(\'rposDiscountLineModal\'\)" class="text-slate-300 hover:text-white">\s*<i class="fa-solid fa-xmark"></i>\s*</button>\s*</div>',
    '''<div class="rpos-modal-header bg-white pb-3 border-b border-slate-100">
                <div class="flex items-center gap-3">
                    <div class="w-10 h-10 rounded-xl bg-sky-50 text-sky-700 border border-sky-200 flex items-center justify-center text-lg">
                        <i class="fa-solid fa-percent"></i>
                    </div>
                    <div>
                        <h3 class="font-black text-slate-800 text-sm">GIẢM GIÁ DÒNG SẢN PHẨM (LINE DISCOUNT)</h3>
                        <p class="text-[11px] text-slate-500">Chiết khấu trực tiếp theo % hoặc số tiền cho từng món hàng</p>
                    </div>
                </div>
                <button type="button" onclick="closeRposModal('rposDiscountLineModal')" class="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center transition">
                    <i class="fa-solid fa-xmark"></i>
                </button>
            </div>''',
    content
)

# Replace Total Discount Header
content = re.sub(
    r'<div class="rpos-modal-header bg-\[#0369a1\]">\s*<div class="rpos-modal-title">\s*<i class="fa-solid fa-tags text-amber-300"></i>\s*<span>GIẢM GIÁ TỔNG HÓA ĐƠN & PHÂN BỔ THUẾ GTGT \(NĐ 123/TT 78\)</span>\s*</div>\s*<button onclick="closeRposModal\(\'rposDiscountTotalModal\'\)" class="text-slate-300 hover:text-white">\s*<i class="fa-solid fa-xmark"></i>\s*</button>\s*</div>',
    '''<div class="rpos-modal-header bg-white pb-3 border-b border-slate-100">
                <div class="flex items-center gap-3">
                    <div class="w-10 h-10 rounded-xl bg-sky-50 text-sky-700 border border-sky-200 flex items-center justify-center text-lg">
                        <i class="fa-solid fa-tags"></i>
                    </div>
                    <div>
                        <h3 class="font-black text-slate-800 text-sm">GIẢM GIÁ TỔNG HÓA ĐƠN & PHÂN BỔ THUẾ GTGT</h3>
                        <p class="text-[11px] text-slate-500">Chuẩn Nghị định 123/2020/NĐ-CP & TT 78/2021/TT-BTC • Phân bổ tỷ lệ thuế 8% và 10%</p>
                    </div>
                </div>
                <button type="button" onclick="closeRposModal('rposDiscountTotalModal')" class="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center transition">
                    <i class="fa-solid fa-xmark"></i>
                </button>
            </div>''',
    content
)

# Replace Special Discount Header
content = re.sub(
    r'<div class="rpos-modal-header bg-\[#1e40af\]">\s*<div class="rpos-modal-title">\s*<i class="fa-regular fa-star text-amber-300"></i>\s*<span>GIẢM GIÁ ĐẶC BIỆT & NGOẠI LỆ \(YÊU CẦU QUYỀN QUẢN LÝ\)</span>\s*</div>\s*<button onclick="closeRposModal\(\'rposSpecialDiscountModal\'\)" class="text-slate-300 hover:text-white">\s*<i class="fa-solid fa-xmark"></i>\s*</button>\s*</div>',
    '''<div class="rpos-modal-header bg-white pb-3 border-b border-slate-100">
                <div class="flex items-center gap-3">
                    <div class="w-10 h-10 rounded-xl bg-blue-50 text-blue-700 border border-blue-200 flex items-center justify-center text-lg">
                        <i class="fa-regular fa-star"></i>
                    </div>
                    <div>
                        <h3 class="font-black text-slate-800 text-sm">GIẢM GIÁ ĐẶC BIỆT & NGOẠI LỆ (QUẢN LÝ PHÊ DUYỆT)</h3>
                        <p class="text-[11px] text-slate-500">Ghi nhận vào sổ kiểm toán nội bộ ERP Audit Trail</p>
                    </div>
                </div>
                <button type="button" onclick="closeRposModal('rposSpecialDiscountModal')" class="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center transition">
                    <i class="fa-solid fa-xmark"></i>
                </button>
            </div>''',
    content
)

# Replace Voucher Header
content = re.sub(
    r'<div class="rpos-modal-header bg-\[#7c3aed\]">\s*<div class="rpos-modal-title">\s*<i class="fa-solid fa-ticket text-amber-300"></i>\s*<span>ÁP DỤNG PHIẾU GIẢM GIÁ VOUCHER / MÃ COUPON</span>\s*</div>\s*<button onclick="closeRposModal\(\'rposVoucherModal\'\)" class="text-slate-300 hover:text-white">\s*<i class="fa-solid fa-xmark"></i>\s*</button>\s*</div>',
    '''<div class="rpos-modal-header bg-white pb-3 border-b border-slate-100">
                <div class="flex items-center gap-3">
                    <div class="w-10 h-10 rounded-xl bg-purple-50 text-purple-700 border border-purple-200 flex items-center justify-center text-lg">
                        <i class="fa-solid fa-ticket"></i>
                    </div>
                    <div>
                        <h3 class="font-black text-slate-800 text-sm">ÁP DỤNG PHIẾU GIẢM GIÁ VOUCHER / MÃ COUPON</h3>
                        <p class="text-[11px] text-slate-500">Nhập mã ưu đãi, quét coupon barcode hoặc chọn voucher có sẵn</p>
                    </div>
                </div>
                <button type="button" onclick="closeRposModal('rposVoucherModal')" class="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center transition">
                    <i class="fa-solid fa-xmark"></i>
                </button>
            </div>''',
    content
)

# Replace Loyalty Tier Header
content = re.sub(
    r'<div class="rpos-modal-header bg-\[#0284c7\]">\s*<div class="rpos-modal-title">\s*<i class="fa-solid fa-user-check text-amber-300"></i>\s*<span>ĐẶC QUYỀN HẠNG VIP & ĐỔI ĐIỂM THƯỞNG</span>\s*</div>\s*<button onclick="closeRposModal\(\'rposLoyaltyTierModal\'\)" class="text-slate-300 hover:text-white">\s*<i class="fa-solid fa-xmark"></i>\s*</button>\s*</div>',
    '''<div class="rpos-modal-header bg-white pb-3 border-b border-slate-100">
                <div class="flex items-center gap-3">
                    <div class="w-10 h-10 rounded-xl bg-sky-50 text-sky-700 border border-sky-200 flex items-center justify-center text-lg">
                        <i class="fa-solid fa-user-check"></i>
                    </div>
                    <div>
                        <h3 class="font-black text-slate-800 text-sm">ĐẶC QUYỀN HẠNG VIP & ĐỔI ĐIỂM THƯỞNG</h3>
                        <p class="text-[11px] text-slate-500">Áp dụng chiết khấu hạng thẻ hội viên và quy đổi điểm thưởng</p>
                    </div>
                </div>
                <button type="button" onclick="closeRposModal('rposLoyaltyTierModal')" class="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center transition">
                    <i class="fa-solid fa-xmark"></i>
                </button>
            </div>''',
    content
)

# Clean up any border-t-4 colored lines on modal boxes to give 100% unified standard border border-slate-200
content = re.sub(r'class="rpos-modal-box border-t-4 border-[a-z]+-\d+"', 'class="rpos-modal-box border border-slate-200"', content)

with open('view_retail_pos.html', 'w', encoding='utf-8') as f:
    f.write(content)

print("Standardized all modal headers to Clean Light Enterprise!")
