const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

test('modal_lounge.html contains complete Grocerant 5-star SOP & 34-item daily checklist structure', () => {
    const modalHtml = fs.readFileSync(path.join(__dirname, '..', 'modal_lounge.html'), 'utf8');

    // 1. Philosophy & Banner
    assert.match(modalHtml, /Tiêu Chuẩn SOP &amp; Biểu Mẫu Checklist Grocerant Cao Cấp/);
    assert.match(modalHtml, /triển lãm nghệ thuật ẩm thực/);
    assert.match(modalHtml, /Khách sạn &amp; Nhà hàng 5 Sao/);
    assert.match(modalHtml, /Vận Hành Không Tì Vết/);

    // 2. Control buttons
    assert.match(modalHtml, /id="sopTabBtn_checklist"/);
    assert.match(modalHtml, /id="sopTabBtn_guide"/);
    assert.match(modalHtml, /onclick="saveLoungeSOPChecklistRecord\(\)"/);
    assert.match(modalHtml, /onclick="printLoungeSOPChecklist\(\)"/);
    assert.match(modalHtml, /onclick="openLoungeSOPHistoryModal\(\)"/);
    assert.match(modalHtml, /onclick="resetLoungeSOPChecklist\(\)"/);

    // 3. Shift metadata
    assert.match(modalHtml, /id="sopShiftDate"/);
    assert.match(modalHtml, /id="sopShiftName"/);
    assert.match(modalHtml, /id="sopShiftStore"/);
    assert.match(modalHtml, /id="sopShiftChecker"/);

    // 4. Progress tracker metrics
    assert.match(modalHtml, /id="sopProgressPercent"/);
    assert.match(modalHtml, /id="sopProgressBarTrack"/);
    assert.match(modalHtml, /id="sopProgressCount"/);
    assert.match(modalHtml, /id="sopProgressTotal"/);
    assert.match(modalHtml, /id="sopProgressVM"/);
    assert.match(modalHtml, /id="sopProgressBar"/);
    assert.match(modalHtml, /id="sopProgressCashier"/);

    // 5. 3 Core Roles with 34 items
    // Role 1: Visual Merchandiser & Sales (11 items)
    assert.match(modalHtml, /data-role="vm_sales"/);
    assert.match(modalHtml, /1\. Nhân Viên Quầy Kệ \(Visual Merchandiser &amp; Sales\)/);
    assert.match(modalHtml, /id="sopCheck_vm_open_1"/); // Diện mạo
    assert.match(modalHtml, /id="sopCheck_vm_open_2"/); // Layout Facing
    assert.match(modalHtml, /id="sopCheck_vm_open_3"/); // Vệ sinh quầy kệ
    assert.match(modalHtml, /id="sopCheck_vm_open_4"/); // Price tag
    assert.match(modalHtml, /id="sopCheck_vm_open_5"/); // Nhiệt độ tủ mát 2C - 5C
    assert.match(modalHtml, /id="sopInput_vm_open_temp"/);
    assert.match(modalHtml, /id="sopCheck_vm_run_1"/);  // Bổ sung FIFO
    assert.match(modalHtml, /id="sopCheck_vm_run_2"/);  // Hỗ trợ Lounge cold cut
    assert.match(modalHtml, /id="sopCheck_vm_run_3"/);  // Tư vấn 1.5m
    assert.match(modalHtml, /id="sopCheck_vm_close_1"/); // Kiểm tra date hủy
    assert.match(modalHtml, /id="sopCheck_vm_close_2"/); // Vệ sinh cuối ngày
    assert.match(modalHtml, /id="sopCheck_vm_close_3"/); // Bàn giao thu mua
    assert.match(modalHtml, /id="sopInput_vm_close_notes"/);

    // Role 2: Bartender / Mixologist (11 items)
    assert.match(modalHtml, /data-role="bartender"/);
    assert.match(modalHtml, /2\. Bartender \/ Mixologist \(Lounge Area\)/);
    assert.match(modalHtml, /id="sopCheck_bar_open_1"/); // Máy móc
    assert.match(modalHtml, /id="sopCheck_bar_open_2"/); // Mise en place
    assert.match(modalHtml, /id="sopCheck_bar_open_3"/); // Lau bóng ly pha lê
    assert.match(modalHtml, /id="sopCheck_bar_open_4"/); // Đá tinh khiết
    assert.match(modalHtml, /id="sopCheck_bar_run_1"/);  // Pha chế <= 5 phút
    assert.match(modalHtml, /id="sopCheck_bar_run_2"/);  // Khui vang siêu thị tại bàn
    assert.match(modalHtml, /id="sopCheck_bar_run_3"/);  // Không đọng ly > 10p
    assert.match(modalHtml, /id="sopCheck_bar_close_1"/); // Backflush Cafiza
    assert.match(modalHtml, /id="sopCheck_bar_close_2"/); // Dán nhãn date màng bọc
    assert.match(modalHtml, /id="sopCheck_bar_close_3"/); // Xả cạn bồn đá
    assert.match(modalHtml, /id="sopCheck_bar_close_4"/); // Requisition kiểm kho
    assert.match(modalHtml, /id="sopInput_bar_close_notes"/);

    // Role 3: Cashier & Reception (12 items)
    assert.match(modalHtml, /data-role="cashier"/);
    assert.match(modalHtml, /3\. Thu Ngân &amp; Tiếp Đón \(Cashier &amp; Reception\)/);
    assert.match(modalHtml, /id="sopCheck_cash_open_1"/); // Diện mạo tươi tắn
    assert.match(modalHtml, /id="sopCheck_cash_open_2"/); // Kiểm tra hệ thống POS
    assert.match(modalHtml, /id="sopCheck_cash_open_3"/); // Tiền mồi float money
    assert.match(modalHtml, /id="sopInput_cash_open_float"/);
    assert.match(modalHtml, /id="sopCheck_cash_open_4"/); // Túi xách giấy cao cấp
    assert.match(modalHtml, /id="sopCheck_cash_run_1"/);  // Chào đón điều phối
    assert.match(modalHtml, /id="sopCheck_cash_run_2"/);  // Combo Billing siêu thị + lounge
    assert.match(modalHtml, /id="sopCheck_cash_run_3"/);  // Thanh toán 2 tay
    assert.match(modalHtml, /id="sopCheck_cash_run_4"/);  // Đóng gói tinh tế
    assert.match(modalHtml, /id="sopCheck_cash_close_1"/); // Z-Report POS
    assert.match(modalHtml, /id="sopCheck_cash_close_2"/); // Đếm tiền thực tế khớp 100%
    assert.match(modalHtml, /id="sopInput_cash_close_amount"/);
    assert.match(modalHtml, /id="sopCheck_cash_close_3"/); // Niêm phong két
    assert.match(modalHtml, /id="sopCheck_cash_close_4"/); // Tắt thiết bị

    // 6. Guide View & History Modal
    assert.match(modalHtml, /id="sopView_guide"/);
    assert.match(modalHtml, /SOP-01: QUY TRÌNH MỞ CA SÁNG/);
    assert.match(modalHtml, /SOP-02: TIÊU CHUẨN VỆ SINH KHĂN LAU 3 MÀU/);
    assert.match(modalHtml, /SOP-03: QUY TRÌNH PHỤC VỤ CHUẨN 5 SAO/);
    assert.match(modalHtml, /SOP-04: ĐÓNG CA &amp; XẢ BỘT CAFIZA MÁY PHA/);
    assert.match(modalHtml, /SOP-05: PHỤC VỤ VANG &amp; COLD CUT TẠI BÀN/);
    assert.match(modalHtml, /SOP-06: NGHỆ THUẬT QUẦY KỆ "TRIỂN LÃM ẨM THỰC"/);
    assert.match(modalHtml, /id="modalSopChecklistHistory"/);
});

test('js_module_lounge.html exports SOP functions and manages state, progress, and history', () => {
    const jsLounge = fs.readFileSync(path.join(__dirname, '..', 'js_module_lounge.html'), 'utf8');

    // 1. Verify function declarations and exports
    assert.match(jsLounge, /function initLoungeSOPScreen\(\)/);
    assert.match(jsLounge, /function toggleSopCheckItem\(itemId\)/);
    assert.match(jsLounge, /function updateLoungeSOPProgress\(\)/);
    assert.match(jsLounge, /function saveLoungeSOPChecklistRecord\(\)/);
    assert.match(jsLounge, /function resetLoungeSOPChecklist\(\)/);
    assert.match(jsLounge, /function printLoungeSOPChecklist\(\)/);
    assert.match(jsLounge, /window\.initLoungeSOPScreen\s*=\s*initLoungeSOPScreen/);
    assert.match(jsLounge, /window\.toggleSopCheckItem\s*=\s*toggleSopCheckItem/);
    assert.match(jsLounge, /window\.saveLoungeSOPChecklistRecord\s*=\s*saveLoungeSOPChecklistRecord/);

    // 2. VM Simulation of SOP Checklist logic
    const domElements = {};
    function getOrCreateEl(id) {
        if (!domElements[id]) {
            domElements[id] = {
                id,
                value: '',
                innerText: '',
                style: {},
                classList: {
                    classes: new Set(),
                    add(...cls) { cls.forEach(c => this.classes.add(c)); },
                    remove(...cls) { cls.forEach(c => this.classes.delete(c)); },
                    contains(c) { return this.classes.has(c); },
                    toggle(c, force) { if (force !== undefined) { force ? this.classes.add(c) : this.classes.delete(c); } else { this.classes.has(c) ? this.classes.delete(c) : this.classes.add(c); } }
                },
                getAttribute: () => null,
                checked: false
            };
        }
        return domElements[id];
    }

    const localStorageStore = {};
    const sandbox = {
        document: {
            getElementById: id => getOrCreateEl(id),
            querySelectorAll: () => []
        },
        window: {
            currentUserStore: 'Store Hanoi Centre (RGSTBP)',
            currentUserName: 'Duty Manager Annam'
        },
        localStorage: {
            getItem: k => localStorageStore[k] || null,
            setItem: (k, v) => { localStorageStore[k] = String(v); }
        },
        console: { log: () => {}, warn: () => {} },
        showToast: () => {},
        confirm: () => true
    };

    vm.createContext(sandbox);

    // Run slice of SOP script in sandbox
    const sopSnippet = jsLounge.slice(
        jsLounge.indexOf('const LOUNGE_SOP_TOTAL_ITEMS = 34;'),
        jsLounge.indexOf('window.loadLoungeStockData = loadLoungeStockData;')
    );

    vm.runInContext(sopSnippet, sandbox);

    // Test 1: Initialize screen
    sandbox.initLoungeSOPScreen();
    assert.equal(sandbox.document.getElementById('sopShiftStore').value, 'Store Hanoi Centre (RGSTBP)');
    assert.equal(sandbox.document.getElementById('sopShiftChecker').value, 'Duty Manager Annam');
    assert.equal(sandbox.document.getElementById('sopProgressCount').innerText, '0');
    assert.equal(sandbox.document.getElementById('sopProgressPercent').innerText, '0%');

    // Test 2: Check 5 items in VM Sales and verify progress
    sandbox.toggleSopCheckItem('vm_open_1');
    sandbox.toggleSopCheckItem('vm_open_2');
    sandbox.toggleSopCheckItem('vm_open_3');
    sandbox.toggleSopCheckItem('vm_open_4');
    sandbox.toggleSopCheckItem('vm_open_5');
    sandbox.updateSopInput('vm_open_temp', '3.5°C');

    assert.equal(sandbox.document.getElementById('sopProgressCount').innerText, '5');
    assert.equal(sandbox.document.getElementById('sopProgressVM').innerText, '5/11');
    assert.equal(sandbox.document.getElementById('sopProgressPercent').innerText, '15%'); // 5 / 34 = 14.7% -> 15%

    // Test 3: Save record to history
    sandbox.saveLoungeSOPChecklistRecord();
    const history = JSON.parse(localStorageStore['lounge_sop_history'] || '[]');
    assert.equal(history.length, 1);
    assert.equal(history[0].totalDone, 5);
    assert.equal(history[0].percent, 15);
    assert.equal(history[0].inputs['vm_open_temp'], '3.5°C');

    // Test 4: Reset checklist
    sandbox.resetLoungeSOPChecklist();
    assert.equal(sandbox.document.getElementById('sopProgressCount').innerText, '0');
    assert.equal(sandbox.document.getElementById('sopProgressPercent').innerText, '0%');
});

