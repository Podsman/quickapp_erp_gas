import re

with open('js_module_retail_pos.html', 'r', encoding='utf-8') as f:
    code = f.read()

# 1. Update closeRposModal & openRposModal
old_modal_helper = '''    // Modal Helpers
    window.closeRposModal = function(modalId) {
        const m = document.getElementById(modalId);
        if (m) m.style.display = 'none';
    };'''

new_modal_helper = '''    // Modal Helpers (Clean Light Enterprise Multi-Modal Manager)
    window.closeAllRposModals = function() {
        document.querySelectorAll('.rpos-modal-overlay').forEach(el => {
            el.style.display = 'none';
        });
    };

    window.closeRposModal = function(modalId) {
        const m = document.getElementById(modalId);
        if (m) m.style.display = 'none';
    };

    window.openRposModal = function(modalId) {
        window.closeAllRposModals();
        const m = document.getElementById(modalId);
        if (m) {
            m.style.display = 'flex';
        }
    };'''

if old_modal_helper in code:
    code = code.replace(old_modal_helper, new_modal_helper)
else:
    print("Warning: old_modal_helper not found directly")

# 2. Update executeManagerAction switch cases for refund_cash and daily_report
old_exec_cases = '''            case 'refund_cash':
                if (typeof showToast === 'function') showToast('Đã duyệt phiếu chi hoàn tiền mặt cho khách hàng', 'success');
                break;

            case 'daily_report':
            case 'reports':
                if (typeof showToast === 'function') showToast('Đã mở Báo cáo doanh thu & Kết ca bán lẻ ngày hôm nay', 'info');
                break;'''

new_exec_cases = '''            case 'refund_cash':
                window.rposOpenRefundCashModal();
                break;

            case 'daily_report':
            case 'reports':
                window.rposOpenDailyReportModal();
                break;'''

if old_exec_cases in code:
    code = code.replace(old_exec_cases, new_exec_cases)
else:
    print("Warning: old_exec_cases not found directly")

# 3. Replace Module 4 placeholder functions with full implementation
old_module4_placeholders = '''    window.rposViewOrderHistory = function() {
        window.rposOpenHeldOrdersModal();
    };

    window.rposSearchOrderOnline = function() {
        const id = prompt('Nhập mã đơn hàng cần tra cứu (INV-...):');
        if (id && typeof showToast === 'function') showToast(`Đang tìm kiếm đơn hàng ${id}...`, 'info');
    };

    window.rposManageDebt = function() {
        if (typeof showToast === 'function') showToast('Sổ công nợ khách hàng: Dư nợ 0 đ', 'info');
    };

    window.toggleRposD365LegacyMode = function() {
        if (typeof showToast === 'function') showToast('Đã đồng bộ hiển thị chuẩn hệ thống ERP Microsoft Dynamics 365', 'info');
    };

    window.rposOpenPosAgent = function() {
        if (typeof showToast === 'function') showToast('POS AI Agent đang hoạt động: Sẵn sàng hỗ trợ thu ngân!', 'info');
    };

    window.toggleRposFullscreen = function() {
        if (!document.fullscreenElement) {
            document.documentElement.requestFullscreen().catch(() => {});
        } else {
            document.exitFullscreen().catch(() => {});
        }
    };

    window.syncRposMasterData = function() {
        if (typeof showToast === 'function') showToast('Đã đồng bộ Master Data giá & tồn kho từ máy chủ!', 'success');
    };'''

new_module4_implementation = '''    // =========================================================================
    // MODULE 4: GIAO DỊCH & BÁO CÁO KẾT CA (RIBBON TÍM) FULL CONTROLLERS
    // =========================================================================

    // Vietnamese Number to Words Converter for ERP Cash Vouchers
    window.rposNumberToWords = function(n) {
        if (!n || n <= 0) return 'Không đồng.';
        const units = ['', ' nghìn', ' triệu', ' tỷ', ' nghìn tỷ'];
        const digits = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'];
        
        function readGroup(group) {
            let res = '';
            const h = Math.floor(group / 100);
            const t = Math.floor((group % 100) / 10);
            const u = group % 10;
            if (h > 0 || t > 0 || u > 0) {
                res += digits[h] + ' trăm ';
                if (t > 1) {
                    res += digits[t] + ' mươi ';
                    if (u === 1) res += 'mốt ';
                    else if (u === 5) res += 'lăm ';
                    else if (u > 0) res += digits[u] + ' ';
                } else if (t === 1) {
                    res += 'mười ';
                    if (u === 5) res += 'lăm ';
                    else if (u > 0) res += digits[u] + ' ';
                } else if (t === 0 && u > 0) {
                    res += 'lẻ ' + digits[u] + ' ';
                }
            }
            return res.trim();
        }

        let s = Math.round(n).toString();
        let groups = [];
        while (s.length > 0) {
            groups.unshift(parseInt(s.slice(-3), 10));
            s = s.slice(0, -3);
        }

        let words = '';
        for (let i = 0; i < groups.length; i++) {
            const g = groups[i];
            const uIdx = groups.length - 1 - i;
            if (g > 0) {
                words += readGroup(g) + units[uIdx] + ' ';
            }
        }
        words = words.trim();
        if (!words) return 'Không đồng.';
        words = words.charAt(0).toUpperCase() + words.slice(1) + ' đồng chẵn.';
        return words;
    };

    // --- 1. LỊCH SỬ GIAO DỊCH BÁN HÀNG & ĐƠN TẠM GIỮ (HOLD BILLS) ---
    let rposOrderHistoryData = [
        { id: 'INV-RGSHN-20261018-042', time: '09:42', customer: 'Nguyễn Văn An (VIP Vàng)', cashier: 'Phú Nguyễn', total: 1150000, method: 'BANK_TRANSFER', vat8: 92000, status: 'COMPLETED', itemsCount: 3 },
        { id: 'INV-RGSHN-20261018-041', time: '09:15', customer: 'Trần Thị Mai (VIP Bạc)', cashier: 'Phú Nguyễn', total: 680000, method: 'CASH', vat8: 54400, status: 'COMPLETED', itemsCount: 2 },
        { id: 'INV-RGSHN-20261018-040', time: '08:50', customer: 'Khách lẻ vãng lai', cashier: 'Thu Hương', total: 245000, method: 'CASH', vat8: 19600, status: 'COMPLETED', itemsCount: 1 },
        { id: 'HOLD-RGSHN-20261018-001', time: '08:30', customer: 'Bàn 04 - Khách ăn tại chỗ', cashier: 'Thu Hương', total: 890000, method: 'PENDING', vat8: 71200, status: 'HOLD', itemsCount: 4, lines: [
            { id: 'AG-WIN-01', title: 'Rượu Vang Đỏ Chateau Margaux 750ml', sku: 'AG-WIN-01', qty: 1, price: 650000, unit: 'Chai', taxRate: 0.08 },
            { id: 'AG-CHS-02', title: 'Phô Mai Pháp Brie De Meaux 200g', sku: 'AG-CHS-02', qty: 1, price: 240000, unit: 'Hộp', taxRate: 0.08 }
        ]},
        { id: 'REF-RGSHN-20261018-001', time: '08:10', customer: 'Lê Hoàng Nam', cashier: 'Phú Nguyễn', total: 340000, method: 'CASH_REFUND', vat8: 27200, status: 'REFUND', itemsCount: 1 }
    ];

    let rposCurrentHistoryTab = 'ALL';

    window.rposViewOrderHistory = function() {
        window.openRposModal('rposOrderHistoryModal');
        rposRenderOrderHistoryList();
    };

    window.rposSwitchOrderHistoryTab = function(tab) {
        rposCurrentHistoryTab = tab;
        const tabs = ['ALL', 'COMPLETED', 'HOLD', 'REFUND'];
        tabs.forEach(t => {
            const btn = document.getElementById(`rposHistTabBtn_${t}`);
            if (btn) {
                if (t === tab) {
                    btn.className = 'px-3 py-1.5 rounded-lg text-xs font-bold bg-purple-700 text-white shadow-xs transition';
                } else {
                    btn.className = 'px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-600 transition';
                }
            }
        });
        rposRenderOrderHistoryList();
    };

    window.rposFilterOrderHistory = function(query) {
        rposRenderOrderHistoryList(query);
    };

    function rposRenderOrderHistoryList(query = '') {
        const tbody = document.getElementById('rposOrderHistoryTbody');
        if (!tbody) return;
        const q = (query || '').toLowerCase().trim();

        const filtered = rposOrderHistoryData.filter(item => {
            if (rposCurrentHistoryTab !== 'ALL' && item.status !== rposCurrentHistoryTab) return false;
            if (!q) return true;
            return item.id.toLowerCase().includes(q) ||
                   item.customer.toLowerCase().includes(q) ||
                   item.cashier.toLowerCase().includes(q);
        });

        if (filtered.length === 0) {
            tbody.innerHTML = `<tr><td colspan="7" class="text-center py-8 text-slate-400 italic">Không có giao dịch nào khớp với bộ lọc</td></tr>`;
            return;
        }

        tbody.innerHTML = filtered.map(item => {
            let statusBadge = '';
            if (item.status === 'COMPLETED') {
                statusBadge = '<span class="px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-100 text-emerald-800">Thành công</span>';
            } else if (item.status === 'HOLD') {
                statusBadge = '<span class="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-100 text-amber-800">Tạm hoãn</span>';
            } else {
                statusBadge = '<span class="px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-100 text-rose-800">Hoàn tiền</span>';
            }

            let payMethodText = item.method === 'BANK_TRANSFER' ? 'Chuyển khoản (VietQR)' : (item.method === 'CASH' ? 'Tiền mặt' : (item.method === 'HOLD' ? 'Chưa thanh toán' : 'Chi tiền mặt'));

            let actionBtn = '';
            if (item.status === 'HOLD') {
                actionBtn = `<button type="button" onclick="rposRecallHeldOrder('${item.id}')" class="px-2.5 py-1 bg-purple-700 hover:bg-purple-800 text-white rounded-lg text-xs font-bold transition flex items-center gap-1"><i class="fa-solid fa-cart-arrow-down"></i> Mở lại đơn</button>`;
            } else {
                actionBtn = `<button type="button" onclick="rposReprintHistoryInvoice('${item.id}')" class="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-bold transition flex items-center gap-1"><i class="fa-solid fa-print"></i> In lại bill</button>`;
            }

            return `
                <tr class="hover:bg-slate-50 transition border-b border-slate-100 text-xs">
                    <td class="p-2.5 font-mono font-bold text-slate-800">${item.id}</td>
                    <td class="p-2.5 text-slate-500 font-mono">${item.time}</td>
                    <td class="p-2.5 font-semibold text-slate-800">${item.customer}</td>
                    <td class="p-2.5 text-slate-600">${payMethodText}</td>
                    <td class="p-2.5 text-right font-black text-slate-900 font-mono">${item.total.toLocaleString('vi-VN')} đ</td>
                    <td class="p-2.5 text-center">${statusBadge}</td>
                    <td class="p-2.5 text-center">${actionBtn}</td>
                </tr>
            `;
        }).join('');
    }

    window.rposRecallHeldOrder = function(orderId) {
        const order = rposOrderHistoryData.find(o => o.id === orderId);
        if (!order || !order.lines) {
            if (typeof showToast === 'function') showToast('Không tìm thấy dữ liệu mặt hàng của đơn tạm hoãn này!', 'warning');
            return;
        }

        rposCart = JSON.parse(JSON.stringify(order.lines));
        rposSelectedLineIndex = rposCart.length - 1;
        renderRposLines();
        window.closeRposModal('rposOrderHistoryModal');
        rposRecordAuditLog('recall_held_order', `Mở lại đơn tạm giữ ${orderId} vào giỏ hàng`);
        if (typeof showToast === 'function') {
            showToast(`✅ Đã nạp thành công ${rposCart.length} mặt hàng từ đơn tạm hoãn ${orderId} vào giỏ!`, 'success');
        }
    };

    window.rposReprintHistoryInvoice = function(invoiceId) {
        window.closeRposModal('rposOrderHistoryModal');
        const modal = document.getElementById('rposReceiptModal');
        if (modal) modal.style.display = 'flex';
        if (typeof showToast === 'function') {
            showToast(`🖨️ Đang tải hóa đơn ${invoiceId} lên máy in nhiệt K80...`, 'info');
        }
    };

    // --- 2. TRA CỨU & TIẾP NHẬN ĐƠN HÀNG ONLINE ĐA KÊNH ---
    let rposOnlineOrdersData = [
        { id: 'ORD-GRAB-8921', channel: 'GRAB', customer: 'Lê Thu Trang (0903123456)', address: 'Phòng 1204 Tòa Syrena Tây Hồ', total: 1150000, status: 'DRIVER_ARRIVING', items: '1x Rượu Vang Đỏ Chateau Margaux, 2x Phô Mai Pháp Brie', time: '10 phút trước' },
        { id: 'ORD-SPF-5510', channel: 'SHOPEE', customer: 'Trần Đình Trọng (0988776655)', address: '18 Hàng Buồm, Hoàn Kiếm, Hà Nội', total: 850000, status: 'PAID', items: '1x Bò Úc Wagyu Striploin 500g, 1x Bơ Lạt Phục Vụ Bàn', time: '22 phút trước' },
        { id: 'ORD-WEB-3329', channel: 'WEB', customer: 'Hoàng Minh Tuấn (0912888999)', address: 'Vinhomes Riverside Hoa Lan 02', total: 425000, status: 'NEW', items: '3x Bơ Lạt Phục Vụ Bàn, 2x Sốt Cà Chua Ý Barilla', time: '35 phút trước' }
    ];

    let rposCurrentOnlineChannel = 'ALL';

    window.rposSearchOrderOnline = function() {
        window.openRposModal('rposOnlineOrderModal');
        rposRenderOnlineOrdersList();
    };

    window.rposFilterOnlineChannel = function(ch) {
        rposCurrentOnlineChannel = ch;
        ['ALL', 'GRAB', 'SHOPEE', 'WEB'].forEach(c => {
            const btn = document.getElementById(`rposOnlineChBtn_${c}`);
            if (btn) {
                if (c === ch) {
                    btn.className = 'px-3 py-1.5 rounded-lg text-xs font-bold bg-purple-700 text-white shadow-xs transition';
                } else {
                    btn.className = 'px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-600 transition';
                }
            }
        });
        rposRenderOnlineOrdersList();
    };

    window.rposFilterOnlineOrders = function(query) {
        rposRenderOnlineOrdersList(query);
    };

    function rposRenderOnlineOrdersList(query = '') {
        const container = document.getElementById('rposOnlineOrdersListContainer');
        if (!container) return;
        const q = (query || '').toLowerCase().trim();

        const filtered = rposOnlineOrdersData.filter(ord => {
            if (rposCurrentOnlineChannel !== 'ALL' && ord.channel !== rposCurrentOnlineChannel) return false;
            if (!q) return true;
            return ord.id.toLowerCase().includes(q) ||
                   ord.customer.toLowerCase().includes(q) ||
                   ord.items.toLowerCase().includes(q);
        });

        if (filtered.length === 0) {
            container.innerHTML = `<div class="p-8 text-center text-slate-400 italic bg-slate-50 rounded-xl border border-slate-200">Không có đơn hàng online nào phù hợp với điều kiện lọc</div>`;
            return;
        }

        container.innerHTML = filtered.map(ord => {
            let chBadge = '';
            if (ord.channel === 'GRAB') {
                chBadge = '<span class="px-2 py-0.5 rounded-md text-[10px] font-black bg-emerald-100 text-emerald-800">GrabMart</span>';
            } else if (ord.channel === 'SHOPEE') {
                chBadge = '<span class="px-2 py-0.5 rounded-md text-[10px] font-black bg-orange-100 text-orange-800">ShopeeFood</span>';
            } else {
                chBadge = '<span class="px-2 py-0.5 rounded-md text-[10px] font-black bg-sky-100 text-sky-800">Website Store</span>';
            }

            return `
                <div class="p-3 bg-white border border-slate-200 rounded-xl flex items-center justify-between hover:shadow-sm transition">
                    <div class="space-y-1">
                        <div class="flex items-center gap-2">
                            <span class="font-bold text-slate-900 font-mono text-xs">${ord.id}</span>
                            ${chBadge}
                            <span class="text-[11px] text-slate-400 font-medium">• ${ord.time}</span>
                        </div>
                        <div class="text-xs font-bold text-slate-800">${ord.customer}</div>
                        <div class="text-[11px] text-slate-500"><i class="fa-solid fa-location-dot mr-1 text-slate-400"></i>${ord.address}</div>
                        <div class="text-[11px] text-purple-700 font-medium bg-purple-50/60 px-2 py-0.5 rounded inline-block">${ord.items}</div>
                    </div>
                    <div class="text-right space-y-2">
                        <div class="font-black text-base text-slate-900 font-mono">${ord.total.toLocaleString('vi-VN')} đ</div>
                        <button type="button" onclick="rposAcceptOnlineOrder('${ord.id}')" class="px-3.5 py-1.5 bg-purple-700 hover:bg-purple-800 text-white rounded-lg text-xs font-bold shadow-xs transition flex items-center gap-1.5 ml-auto">
                            <i class="fa-solid fa-check"></i> Tiếp nhận đơn
                        </button>
                    </div>
                </div>
            `;
        }).join('');
    }

    window.rposAcceptOnlineOrder = function(orderId) {
        const ord = rposOnlineOrdersData.find(o => o.id === orderId);
        if (!ord) return;
        rposRecordAuditLog('accept_online_order', `Tiếp nhận đơn hàng online ${orderId} (${ord.channel})`);
        window.closeRposModal('rposOnlineOrderModal');
        if (typeof showToast === 'function') {
            showToast(`✅ Đã tiếp nhận đơn ${orderId} thành công! Đã gửi lệnh in Phiếu đóng gói (Packing Slip) tới quầy hàng.`, 'success');
        }
    };

    // --- 3. LẬP PHIẾU CHI HOÀN TIỀN MẶT MẪU SỐ 02 - TT / TT 200 ---
    window.rposOpenRefundCashModal = function() {
        window.openRposModal('rposRefundCashModal');
        const codeEl = document.getElementById('rposRefundVoucherCode');
        const dateEl = document.getElementById('rposRefundDateText');
        const amtInput = document.getElementById('rposRefundCashAmount');

        if (codeEl) codeEl.innerText = `PC-${Date.now().toString().slice(-8)}`;
        if (dateEl) {
            const now = new Date();
            dateEl.innerText = `${now.toLocaleDateString('vi-VN')} ${now.toLocaleTimeString('vi-VN', {hour:'2-digit', minute:'2-digit'})}`;
        }
        if (amtInput) {
            amtInput.value = '150000';
            rposSyncRefundWordAmount(150000);
        }
    };

    window.rposAddRefundAmount = function(amt) {
        const input = document.getElementById('rposRefundCashAmount');
        if (!input) return;
        const cur = parseFloat(input.value) || 0;
        input.value = cur + amt;
        rposSyncRefundWordAmount(input.value);
    };

    window.rposSyncRefundWordAmount = function(val) {
        const wordsEl = document.getElementById('rposRefundAmountInWords');
        const num = parseFloat(val) || 0;
        if (wordsEl) {
            wordsEl.innerText = rposNumberToWords(num);
        }
    };

    window.rposConfirmCashRefund = function() {
        const amtInput = document.getElementById('rposRefundCashAmount');
        const recipientInput = document.getElementById('rposRefundRecipientName');
        const reasonInput = document.getElementById('rposRefundReason');

        const amount = parseFloat((amtInput || {}).value) || 0;
        const recipient = ((recipientInput || {}).value || 'Khách hàng').trim();
        const reason = ((reasonInput || {}).value || 'Hoàn tiền trả hàng').trim();

        if (amount <= 0) {
            if (typeof showToast === 'function') showToast('Vui lòng nhập số tiền chi hoàn hợp lệ!', 'warning');
            return;
        }

        rposRecordAuditLog('cash_refund_voucher', `Lập phiếu chi hoàn tiền ${amount.toLocaleString('vi-VN')} đ cho ${recipient}. Định khoản: Nợ 131 / Có 1111`);
        window.closeRposModal('rposRefundCashModal');

        if (typeof showToast === 'function') {
            showToast(`✅ Đã lập & ghi sổ Quỹ Phiếu chi: ${amount.toLocaleString('vi-VN')} đ cho ${recipient}!`, 'success');
        }
    };

    window.rposPrintCashVoucher = function() {
        if (typeof showToast === 'function') {
            showToast('🖨️ Đang in Phiếu Chi (Mẫu 02 - TT / TT 200) ra máy in văn phòng A5...', 'info');
        }
    };

    // --- 4. BÁO CÁO KẾT CA Z-REPORT & BẢNG KÊ HÓA ĐƠN MTT MẪU 01-1/GTGT ---
    window.rposOpenDailyReportModal = function() {
        window.openRposModal('rposDailyReportModal');
        rposRenderZReportData();
    };

    function rposRenderZReportData() {
        // Compute summary metrics
        const totalRev = 18650000;
        const cashDrawer = 9450000;
        const bankQr = 6800000;
        const cardAmt = 2400000;

        const revEl = document.getElementById('rposZRepTotalRevenue');
        const cashEl = document.getElementById('rposZRepCashDrawer');
        const bankEl = document.getElementById('rposZRepBankTransfer');
        const cardEl = document.getElementById('rposZRepCardAmount');

        if (revEl) revEl.innerText = `${totalRev.toLocaleString('vi-VN')} đ`;
        if (cashEl) cashEl.innerText = `${cashDrawer.toLocaleString('vi-VN')} đ`;
        if (bankEl) bankEl.innerText = `${bankQr.toLocaleString('vi-VN')} đ`;
        if (cardEl) cardEl.innerText = `${cardAmt.toLocaleString('vi-VN')} đ`;

        // Render Sample Table 01-1/GTGT
        const tbody = document.getElementById('rposTaxReport011Tbody');
        if (!tbody) return;

        const sampleInvoices = [
            { stt: 1, series: '1M26TRG', no: '00000125', date: '18/10/2026', buyer: 'Khách lẻ vãng lai', taxId: '', net8: 650000, vat8: 52000, net10: 0, vat10: 0, total: 702000 },
            { stt: 2, series: '1M26TRG', no: '00000126', date: '18/10/2026', buyer: 'Trần Thị Mai', taxId: '', net8: 0, vat8: 0, net10: 245000, vat10: 24500, total: 269500 },
            { stt: 3, series: '1M26TRG', no: '00000127', date: '18/10/2026', buyer: 'CÔNG TY TNHH MINH PHÁT', taxId: '0109887766', net8: 4500000, vat8: 360000, net10: 1200000, vat10: 120000, total: 6180000 },
            { stt: 4, series: '1M26TRG', no: '00000128', date: '18/10/2026', buyer: 'Nguyễn Văn An', taxId: '', net8: 1064815, vat8: 85185, net10: 0, vat10: 0, total: 1150000 }
        ];

        tbody.innerHTML = sampleInvoices.map(inv => `
            <tr class="hover:bg-slate-50 border-b border-slate-100 text-[11px]">
                <td class="p-2 text-center text-slate-500">${inv.stt}</td>
                <td class="p-2 font-mono font-bold text-slate-700">${inv.series}</td>
                <td class="p-2 font-mono font-extrabold text-slate-900">${inv.no}</td>
                <td class="p-2 text-slate-500">${inv.date}</td>
                <td class="p-2 font-semibold text-slate-800">${inv.buyer}</td>
                <td class="p-2 font-mono text-slate-600">${inv.taxId || '---'}</td>
                <td class="p-2 text-right font-mono text-slate-800">${inv.net8.toLocaleString('vi-VN')}</td>
                <td class="p-2 text-right font-mono text-emerald-700 font-bold">${inv.vat8.toLocaleString('vi-VN')}</td>
                <td class="p-2 text-right font-mono text-slate-800">${inv.net10.toLocaleString('vi-VN')}</td>
                <td class="p-2 text-right font-mono text-sky-700 font-bold">${inv.vat10.toLocaleString('vi-VN')}</td>
                <td class="p-2 text-right font-mono text-slate-900 font-extrabold">${inv.total.toLocaleString('vi-VN')} đ</td>
            </tr>
        `).join('');
    }

    window.rposPrintZReportK80 = function() {
        if (typeof showToast === 'function') {
            showToast('🖨️ Đang in Báo Cáo Kết Ca Z-Report chuẩn hóa đơn nhiệt K80...', 'info');
        }
    };

    window.rposExportTaxReport011Excel = function() {
        if (typeof showToast === 'function') {
            showToast('📊 Đang trích xuất Bảng kê Mẫu 01-1/GTGT (Nghị định 123 & TT 78) sang tệp bảng tính Excel/XML CQT...', 'success');
        }
    };

    window.rposCloseShiftZReport = function() {
        if (!confirm('Xác nhận kết ca bán hàng hiện tại và chốt số liệu doanh thu / két tiền vào sổ sách kế toán ERP?')) return;
        rposRecordAuditLog('close_shift_z_report', 'Chốt ca làm việc và in Z-Report tổng kết ca');
        window.closeRposModal('rposDailyReportModal');
        if (typeof showToast === 'function') {
            showToast('✅ ĐÃ KẾT CA BÁN HÀNG THÀNH CÔNG! Hóa đơn kết ca Z-Report đã được in và đồng bộ máy chủ.', 'success');
        }
    };

    // --- 5. QUẢN LÝ CÔNG NỢ KHÁCH HÀNG B2B & LẬP PHIẾU THU NỢ TẠI QUẦY ---
    let rposDebtCustomersData = [
        { id: 'CUST-B2B-01', name: 'CÔNG TY TNHH KHÁCH SẠN METROPOLE HÀ NỘI', taxId: '0100107865', balance: 15200000, limit: 50000000, phone: '024 3826 6919', rep: 'Nguyễn Văn Minh' },
        { id: 'CUST-B2B-02', name: 'ĐẠI SỨ QUÁN PHÁP TẠI HÀ NỘI', taxId: '0101998822', balance: 8750000, limit: 30000000, phone: '024 3944 5700', rep: 'Jean-Luc Dubois' },
        { id: 'CUST-B2B-03', name: 'CÔNG TY CỔ PHẦN TẬP ĐOÀN VINGROUP', taxId: '0101245486', balance: 24600000, limit: 100000000, phone: '024 3974 9999', rep: 'Trần Thị Thu' }
    ];

    window.rposManageDebt = function() {
        window.openRposModal('rposCustomerDebtModal');
        rposRenderDebtCustomersList();
    };

    function rposRenderDebtCustomersList() {
        const container = document.getElementById('rposDebtCustomersListContainer');
        if (!container) return;

        container.innerHTML = rposDebtCustomersData.map(c => `
            <div class="p-3 bg-white border border-slate-200 rounded-xl hover:border-purple-300 transition cursor-pointer flex items-center justify-between"
                 onclick="rposSelectDebtCustomer('${c.id}')">
                <div>
                    <div class="font-extrabold text-slate-900 text-xs">${c.name}</div>
                    <div class="text-[11px] text-slate-500 font-mono mt-0.5">MST: <b>${c.taxId}</b> • SĐT: ${c.phone}</div>
                    <div class="text-[10px] text-slate-400">Người liên hệ: ${c.rep} • Hạn mức tín dụng: ${c.limit.toLocaleString('vi-VN')} đ</div>
                </div>
                <div class="text-right">
                    <div class="text-[10px] text-slate-400 uppercase font-bold">Dư nợ hiện tại</div>
                    <div class="text-sm font-black text-rose-700 font-mono">${c.balance.toLocaleString('vi-VN')} đ</div>
                    <span class="inline-block px-2 py-0.5 rounded text-[10px] font-bold bg-purple-50 text-purple-700 mt-1">Chọn thu nợ</span>
                </div>
            </div>
        `).join('');
    }

    window.rposSelectDebtCustomer = function(custId) {
        const c = rposDebtCustomersData.find(item => item.id === custId);
        if (!c) return;

        const nameInput = document.getElementById('rposDebtPayerName');
        const taxInput = document.getElementById('rposDebtPayerTaxId');
        const amtInput = document.getElementById('rposDebtCollectAmount');
        const curBalEl = document.getElementById('rposDebtSelectedCurrentBal');

        if (nameInput) nameInput.value = c.name;
        if (taxInput) taxInput.value = c.taxId;
        if (amtInput) amtInput.value = c.balance;
        if (curBalEl) curBalEl.innerText = `${c.balance.toLocaleString('vi-VN')} đ`;
    };

    window.rposAddDebtPaymentAmount = function(amt) {
        const input = document.getElementById('rposDebtCollectAmount');
        if (!input) return;
        const cur = parseFloat(input.value) || 0;
        input.value = cur + amt;
    };

    window.rposExecuteDebtCollection = function() {
        const nameInput = document.getElementById('rposDebtPayerName');
        const amtInput = document.getElementById('rposDebtCollectAmount');
        const name = ((nameInput || {}).value || 'Khách hàng B2B').trim();
        const amt = parseFloat((amtInput || {}).value) || 0;

        if (amt <= 0) {
            if (typeof showToast === 'function') showToast('Vui lòng nhập số tiền thu nợ hợp lệ!', 'warning');
            return;
        }

        rposRecordAuditLog('collect_customer_debt', `Thu nợ khách hàng ${name}: ${amt.toLocaleString('vi-VN')} đ (Mẫu 01-TT / TT 200). Nợ 1111 / Có 131`);
        window.closeRposModal('rposCustomerDebtModal');

        if (typeof showToast === 'function') {
            showToast(`✅ Đã lập Phiếu thu nợ (Mẫu 01-TT) số tiền ${amt.toLocaleString('vi-VN')} đ cho ${name}!`, 'success');
        }
    };

    // --- 6. TRUNG TÂM GIÁM SÁT ĐỒNG BỘ POS AGENT & OFFLINE QUEUE ---
    window.syncRposMasterData = function() {
        window.openRposModal('rposSyncAgentModal');
    };

    window.rposOpenPosAgent = function() {
        window.openRposModal('rposSyncAgentModal');
    };

    window.rposSyncCatalogFromCloud = function() {
        if (typeof showToast === 'function') {
            showToast('🔄 Đang đồng bộ 55.000+ sản phẩm & bảng giá từ máy chủ trung tâm...', 'info');
        }
        setTimeout(() => {
            if (typeof showToast === 'function') {
                showToast('✅ Danh mục sản phẩm & chính sách giá đã được cập nhật bản mới nhất!', 'success');
            }
        }, 800);
    };

    window.rposSyncStockFromCloud = function() {
        if (typeof showToast === 'function') {
            showToast('🔄 Đang kéo số dư tồn kho thời gian thực của 35+ chi nhánh & Tổng kho...', 'info');
        }
        setTimeout(() => {
            if (typeof showToast === 'function') {
                showToast('✅ Đã đồng bộ số lượng tồn kho khả dụng (ATP) toàn hệ thống!', 'success');
            }
        }, 800);
    };

    window.rposTriggerFullSync = function() {
        rposRecordAuditLog('pos_full_sync', 'Thực hiện đồng bộ toàn diện cơ sở dữ liệu POS Agent');
        if (typeof showToast === 'function') {
            showToast('⚡ Bắt đầu tiến trình đồng bộ 2 chiều (Handshake Sync) giữa POS và Cloud ERP...', 'info');
        }
        setTimeout(() => {
            window.closeRposModal('rposSyncAgentModal');
            if (typeof showToast === 'function') {
                showToast('🚀 ĐỒNG BỘ HOÀN TẤT: 0 đơn offline tồn đọng • Bảng giá & Tồn kho đã đồng bộ realtime!', 'success');
            }
        }, 1000);
    };

    window.toggleRposD365LegacyMode = function() {
        if (typeof showToast === 'function') showToast('Đã đồng bộ hiển thị chuẩn hệ thống ERP Microsoft Dynamics 365', 'info');
    };

    window.toggleRposFullscreen = function() {
        if (!document.fullscreenElement) {
            document.documentElement.requestFullscreen().catch(() => {});
        } else {
            document.exitFullscreen().catch(() => {});
        }
    };'''

if old_module4_placeholders in code:
    code = code.replace(old_module4_placeholders, new_module4_implementation)
    print("Replaced Module 4 placeholders with full controller implementation!")
else:
    print("Warning: old_module4_placeholders not found directly")

with open('js_module_retail_pos.html', 'w', encoding='utf-8') as f:
    f.write(code)

print("Updated js_module_retail_pos.html successfully!")
