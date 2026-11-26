const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

test('view_movement.html contains semantic IDs for dynamic import/export mode switching', () => {
    const moveHtml = fs.readFileSync(path.join(__dirname, '..', 'view_movement.html'), 'utf8');

    assert.match(moveHtml, /id="movementHeaderIcon"/);
    assert.match(moveHtml, /id="movementHeaderTitle"/);
    assert.match(moveHtml, /id="movementHeaderBadge"/);
    assert.match(moveHtml, /id="movementHeaderSubtitle"/);
    assert.match(moveHtml, /id="movementCard1Title"/);
    assert.match(moveHtml, /id="movementDateLabel"/);
    assert.match(moveHtml, /id="movementWhLabel"/);
    assert.match(moveHtml, /id="movementReasonLabel"/);
    assert.match(moveHtml, /id="movementCard2Title"/);
    assert.match(moveHtml, /id="movementReceiverLabel"/);
    assert.match(moveHtml, /id="movementNotesLabel"/);
    assert.match(moveHtml, /id="movementSummaryTitle"/);
    assert.match(moveHtml, /id="movementQtyLabel"/);
    assert.match(moveHtml, /id="movementMechanismBadge"/);
    assert.match(moveHtml, /id="movementTableHeading"/);
    assert.match(moveHtml, /id="movementQtyTh"/);
    assert.match(moveHtml, /id="movementEmptyIcon"/);
    assert.match(moveHtml, /id="movementEmptyTitle"/);
    assert.match(moveHtml, /id="movementEmptySubtitle"/);
    assert.match(moveHtml, /id="movementFooterNotice"/);
    assert.match(moveHtml, /id="movementMainWorkspace"[\s\S]*?z-\[100150\]/);
});

test('js_module_movement.html supports openMovementWorkspace with import mode for Nhập Kho Nguyên Liệu', () => {
    const moveJs = fs.readFileSync(path.join(__dirname, '..', 'js_module_movement.html'), 'utf8');

    assert.match(moveJs, /function applyMovementWorkspaceMode\(mode\)/);
    assert.match(moveJs, /headerTitle\.innerText\s*=\s*isImport\s*\?\s*'Nhập Kho Nguyên Liệu'\s*:\s*'Xuất Kho Movement \(CSV\)'/);
    assert.match(moveJs, /window\.openMaterialImportWorkspace\s*=/);
    assert.match(moveJs, /window\.applyMovementWorkspaceMode\s*=\s*applyMovementWorkspaceMode/);
    assert.match(moveJs, /currentMovementMode\s*=\s*\(mode === 'import' \|\| mode === 'material_import'\)\s*\?\s*'import'\s*:\s*'export'/);
    assert.match(moveJs, /NhapKho_NguyenLieu_/);
});

test('Lounge module routes Yêu Cầu Nhập Kho Nguyên Liệu to movement workspace in import mode', () => {
    const jsLounge = fs.readFileSync(path.join(__dirname, '..', 'js_module_lounge.html'), 'utf8');
    const modalLounge = fs.readFileSync(path.join(__dirname, '..', 'modal_lounge.html'), 'utf8');

    assert.match(modalLounge, /onclick="openLoungeFoodSafetyInventoryWorkspace\(\)"/);
    assert.match(modalLounge, /Yêu Cầu Nhập Kho Nguyên Liệu/);
    assert.match(jsLounge, /openMovementWorkspace\({\s*mode:\s*'import',\s*source:\s*'lounge'/);
});

test('Price location dynamically resolves and filters based on account store region', () => {
    const moveJs = fs.readFileSync(path.join(__dirname, '..', 'js_module_movement.html'), 'utf8');

    assert.match(moveJs, /function getMovementPriceZones\(\)/);
    assert.match(moveJs, /function detectStoreRegion\(str\)/);
    assert.match(moveJs, /function syncMovementLocationWithStore\(wh, overrideStore\)/);

    // Mock DOM environment to test detectStoreRegion & syncMovementLocationWithStore logic
    const vm = require('node:vm');
    const options = [];
    const mockSelect = {
        innerHTML: '',
        value: '',
        add(opt) { options.push(opt); },
        appendChild(opt) { options.push(opt); },
        get options() { return options; }
    };

    const sandbox = {
        document: {
            getElementById(id) {
                if (id === 'movementLocationSelect') return mockSelect;
                return null;
            },
            createElement(tag) {
                return { value: '', text: '', textContent: '', selected: false };
            }
        },
        window: {},
        localStorage: {
            store: {},
            getItem(key) { return this.store[key] || null; },
            setItem(key, val) { this.store[key] = String(val); }
        },
        sessionStorage: {
            getItem() { return null; },
            setItem() {}
        },
        currentMovementMode: 'import',
        movementSource: 'lounge',
        updateMovementPricesByLocation: () => {}
    };

    vm.createContext(sandbox);

    // Extract getMovementPriceZones, detectStoreRegion & syncMovementLocationWithStore from moveJs
    const scriptCode = `
        let currentMovementMode = 'import';
        let movementSource = 'lounge';
        let currentUserStore = '';
        let currentUserRole = '';
        function updateMovementPricesByLocation() {}
    ` + moveJs.slice(moveJs.indexOf('function getMovementPriceZones()'), moveJs.indexOf('window.updateMovementWhPreview = function()'));

    vm.runInContext(scriptCode, sandbox);

    // 1. Verify detectStoreRegion maps legacy stores to ZONE_1 / ZONE_2
    assert.equal(sandbox.detectStoreRegion('Store Hanoi Centre RGSTBP HANATBP S01_17'), 'ZONE_1');
    assert.equal(sandbox.detectStoreRegion('Store Hai Bà Trưng RGSHBT SGNAHBT S02_14'), 'ZONE_2');
    assert.equal(sandbox.detectStoreRegion('Store Thảo Điền RGSTD SGNTD'), 'ZONE_2');
    assert.equal(sandbox.detectStoreRegion('Store Long Biên RGSVLB HANAVLB'), 'ZONE_1');

    // 2. Test Zone 1 store account in Lounge
    options.length = 0;
    sandbox.window.currentUserStore = 'RGSTBP';
    sandbox.syncMovementLocationWithStore({ code: 'RGSTBP', site: 'HANATBP', label: 'Store Hanoi Centre' });
    assert.equal(options.length, 1);
    assert.equal(options[0].value, 'ZONE_1');
    assert.equal(options[0].text, 'Vùng giá 1 (Zone 1)');
    assert.equal(mockSelect.value, 'ZONE_1');

    // 3. Test Zone 2 store account in Lounge
    options.length = 0;
    sandbox.window.currentUserStore = 'RGSHBT';
    sandbox.syncMovementLocationWithStore({ code: 'RGSHBT', site: 'SGNAHBT', label: 'Store Hai Bà Trưng' });
    assert.equal(options.length, 1);
    assert.equal(options[0].value, 'ZONE_2');
    assert.equal(options[0].text, 'Vùng giá 2 (Zone 2)');
    assert.equal(mockSelect.value, 'ZONE_2');
});


