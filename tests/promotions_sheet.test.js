const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function readScript(fileName) {
    const html = fs.readFileSync(path.join(__dirname, '..', fileName), 'utf8');
    const scripts = Array.from(html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi));
    assert.equal(scripts.length, 1, `${fileName} should contain one script`);
    return scripts[0][1];
}

test('promotions module in js_module_promotions.html references Google Sheets discountConfig and provides full CRUD', () => {
    const script = readScript('js_module_promotions.html');
    assert.doesNotThrow(() => new Function(script), 'js_module_promotions.html should parse without syntax error');

    const storage = new Map();
    const elements = new Map();

    function mockElement(id) {
        if (!elements.has(id)) {
            elements.set(id, {
                id,
                value: '',
                innerText: '',
                innerHTML: '',
                className: '',
                style: {
                    display: '',
                    setProperty(prop, val) { this[prop] = val; }
                },
                classList: {
                    add() {},
                    remove() {}
                },
                children: [],
                appendChild(c) { this.children.push(c); },
                selected: false,
                closest: () => null,
                querySelectorAll: () => [],
                querySelector: () => null,
                addEventListener: () => {},
                focus: () => {}
            });
        }
        return elements.get(id);
    }

    const context = {
        console,
        setTimeout: () => {},
        clearTimeout: () => {},
        setInterval: () => {},
        clearInterval: () => {},
        window: {},
        localStorage: {
            getItem: (k) => storage.get(k) || null,
            setItem: (k, v) => storage.set(k, String(v)),
            removeItem: (k) => storage.delete(k)
        },
        sessionStorage: {
            getItem: () => 'mock-token',
            setItem: () => {},
            removeItem: () => {}
        },
        document: {
            getElementById: (id) => mockElement(id),
            body: {
                insertAdjacentHTML: () => {},
                appendChild: () => {},
                removeChild: () => {}
            },
            createElement: (tag) => ({
                tag,
                value: '',
                innerText: '',
                innerHTML: '',
                className: '',
                children: [],
                appendChild(c) { this.children.push(c); },
                closest: () => null,
                querySelectorAll: () => [],
                querySelector: () => null,
                addEventListener: () => {},
                click: () => {}
            }),
            querySelectorAll: () => [],
            querySelector: () => null
        },
        Blob: class { constructor(parts) { this.parts = parts; } },
        URL: {
            createObjectURL: () => 'blob:mock',
            revokeObjectURL: () => {}
        },
        showToast: () => {}
    };
    context.window = context;

    vm.createContext(context);
    vm.runInContext(script, context);

    // Verify window exports
    assert.equal(typeof context.loadPromotions, 'function');
    assert.equal(typeof context.savePromotions, 'function');
    assert.equal(typeof context.renderPromoPricesTable, 'function');
    assert.equal(typeof context.renderPromoVouchersTable, 'function');
    assert.equal(typeof context.filterPromoPricesTable, 'function');
    assert.equal(typeof context.openCreatePromotionWizardModal, 'function');
    assert.equal(typeof context.editPromotionCampaign, 'function');
    assert.equal(typeof context.savePromotionCampaign, 'function');
    assert.equal(typeof context.deletePromotionCampaign, 'function');
    assert.equal(typeof context.togglePromotionStatus, 'function');
    assert.equal(typeof context.refreshPromotionsFromSheet, 'function');
    assert.equal(typeof context.exportPromotionsToExcel, 'function');
    assert.ok(Array.isArray(context.DEFAULT_PROMOTIONS_DATA));

    // Verify initial 13 campaigns from Google Sheets screenshot
    const promos = context.DEFAULT_PROMOTIONS_DATA;
    assert.equal(promos.length, 13, 'Should have exactly 13 default campaigns matching Google Sheet discountConfig');

    const item1 = promos.find(p => p.name.includes('Giảm giá 10% hàng cận date'));
    assert.ok(item1);
    assert.equal(item1.type, 'PERCENT');
    assert.equal(item1.value, 10);
    assert.equal(item1.category, 'ALL');
    assert.equal(item1.status, 'OPEN');

    const item7 = promos.find(p => p.name.includes('Giảm giá 100% mua 1 tặng 1'));
    assert.ok(item7);
    assert.equal(item7.value, 100);

    const item12 = promos.find(p => p.name.includes('Giảm 50k đơn trên 500k'));
    assert.ok(item12);
    assert.equal(item12.type, 'FIXED');
    assert.equal(item12.value, 50000);
    assert.equal(item12.minOrder, 500000);

    const item13 = promos.find(p => p.name.includes('Giảm 100k đơn trên 1000k'));
    assert.ok(item13);
    assert.equal(item13.type, 'FIXED');
    assert.equal(item13.value, 100000);
    assert.equal(item13.minOrder, 1000000);

    // Test renderPromoPricesTable updates KPI cards
    context.renderPromoPricesTable();
    assert.equal(mockElement('kpiTotalPromos').innerText, '13 CTKM');
    assert.equal(mockElement('kpiActivePromos').innerText, '13 OPEN');
    assert.equal(mockElement('kpiPercentPromos').innerText, '11 Giảm %');
    assert.equal(mockElement('kpiFixedPromos').innerText, '2 Giảm VNĐ');
    assert.ok(mockElement('promoPricesTableBody').innerHTML.includes('Giảm giá 10% hàng cận date'));

    // Test add new promotion campaign via savePromotionCampaign
    mockElement('editPromoIndex').value = '-1';
    mockElement('editPromoId').value = '';
    mockElement('newPromoName').value = 'Lễ Hội Rượu Vang Grand Cru Giảm 20%';
    mockElement('newPromoType').value = 'PERCENT';
    mockElement('newPromoValue').value = '20';
    mockElement('newPromoCategory').value = 'Rượu Vang & Đồ Uống';
    mockElement('newPromoStartDate').value = '2026-10-25';
    mockElement('newPromoEndDate').value = '2026-11-25';
    mockElement('newPromoMinOrder').value = '1000000';
    mockElement('newPromoStatus').value = 'OPEN';

    context.savePromotionCampaign();
    let updatedPromos = context.loadPromotions();
    assert.equal(updatedPromos.length, 14, 'Should contain 14 campaigns after adding');
    const added = updatedPromos.find(p => p.name === 'Lễ Hội Rượu Vang Grand Cru Giảm 20%');
    assert.ok(added);
    assert.equal(added.value, 20);
    assert.equal(added.category, 'Rượu Vang & Đồ Uống');

    // Test edit promotion campaign
    const addedIdx = updatedPromos.findIndex(p => p.name === 'Lễ Hội Rượu Vang Grand Cru Giảm 20%');
    context.editPromotionCampaign(addedIdx);
    assert.equal(mockElement('newPromoName').value, 'Lễ Hội Rượu Vang Grand Cru Giảm 20%');

    mockElement('newPromoValue').value = '25';
    mockElement('newPromoName').value = 'Lễ Hội Rượu Vang Grand Cru Giảm 25%';
    context.savePromotionCampaign();

    updatedPromos = context.loadPromotions();
    assert.equal(updatedPromos[addedIdx].value, 25);
    assert.equal(updatedPromos[addedIdx].name, 'Lễ Hội Rượu Vang Grand Cru Giảm 25%');

    // Test toggle status
    context.togglePromotionStatus(addedIdx);
    updatedPromos = context.loadPromotions();
    assert.equal(updatedPromos[addedIdx].status, 'CLOSE');

    context.togglePromotionStatus(addedIdx);
    updatedPromos = context.loadPromotions();
    assert.equal(updatedPromos[addedIdx].status, 'OPEN');

    // Test delete promotion campaign
    context.confirm = () => true;
    context.deletePromotionCampaign(addedIdx);
    updatedPromos = context.loadPromotions();
    assert.equal(updatedPromos.length, 13);
    assert.ok(!updatedPromos.some(p => p.name === 'Lễ Hội Rượu Vang Grand Cru Giảm 25%'));
});

test('modal_promotions.html contains 10-column table and complete CRUD fields referencing discountConfig', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'modal_promotions.html'), 'utf8');

    // 1. Check price list table header
    const priceListSection = html.slice(html.indexOf('id="promotionsPriceListModal"'), html.indexOf('id="promotionsVouchersModal"'));
    const theadMatch = priceListSection.match(/<thead[^>]*>([\s\S]*?)<\/thead>/i);
    assert.ok(theadMatch, 'Should find thead in promotionsPriceListModal');
    const thMatches = Array.from(theadMatch[1].matchAll(/<th\b/gi));
    assert.equal(thMatches.length, 10, 'Table thead should have exactly 10 columns matching tbody');

    // 2. Check modal header actions and indicators
    assert.match(priceListSection, /discountConfig/);
    assert.match(priceListSection, /id="btnRefreshPromotions"/);
    assert.match(priceListSection, /refreshPromotionsFromSheet\(\)/);
    assert.match(priceListSection, /exportPromotionsToExcel\(\)/);
    assert.match(priceListSection, /openCreatePromotionWizardModal\(\)/);

    // 3. Check KPI elements
    assert.match(priceListSection, /id="kpiTotalPromos"/);
    assert.match(priceListSection, /id="kpiActivePromos"/);
    assert.match(priceListSection, /id="kpiPercentPromos"/);
    assert.match(priceListSection, /id="kpiFixedPromos"/);

    // 4. Check Editor / Wizard modal form fields
    assert.match(html, /id="promotionsCreateWizardModal"/);
    assert.match(html, /id="editPromoIndex"/);
    assert.match(html, /id="editPromoId"/);
    assert.match(html, /id="newPromoName"/);
    assert.match(html, /id="newPromoType"/);
    assert.match(html, /id="newPromoValue"/);
    assert.match(html, /id="newPromoCategory"/);
    assert.match(html, /id="newPromoStartDate"/);
    assert.match(html, /id="newPromoEndDate"/);
    assert.match(html, /id="newPromoMinOrder"/);
    assert.match(html, /id="newPromoStatus"/);
    assert.match(html, /id="btnSavePromotion"/);
    assert.match(html, /savePromotionCampaign\(\)/);
});

test('code.gs includes backend functions getDiscountConfig, getPromotionCampaigns, savePromotionCampaignItem, deletePromotionCampaignItem, and submodules APIs', () => {
    const code = fs.readFileSync(path.join(__dirname, '..', 'code.gs'), 'utf8');

    assert.match(code, /function getDiscountConfig\s*\(/);
    assert.match(code, /function getPromotionCampaigns\s*\(/);
    assert.match(code, /function savePromotionCampaignItem\s*\(/);
    assert.match(code, /function deletePromotionCampaignItem\s*\(/);
    assert.match(code, /function togglePromotionCampaignStatus\s*\(/);
    assert.match(code, /discountConfig/);

    // Submodules APIs
    assert.match(code, /function getPromotionSubmodulesData\s*\(/);
    assert.match(code, /function saveFlashSaleItem\s*\(/);
    assert.match(code, /function deleteFlashSaleItem\s*\(/);
    assert.match(code, /function saveGiftComboItem\s*\(/);
    assert.match(code, /function deleteGiftComboItem\s*\(/);
    assert.match(code, /function saveVipTierItem\s*\(/);
    assert.match(code, /function deleteVipTierItem\s*\(/);
    assert.match(code, /function saveRoiCampaignItem\s*\(/);
    assert.match(code, /function deleteRoiCampaignItem\s*\(/);
});

test('promotions submodules (Flash Sale, Gift Combos, VIP Tiers, ROI) support complete Add, Edit, Delete and auto-calculations', () => {
    const script = readScript('js_module_promotions.html');
    const storage = new Map();
    const elements = new Map();

    function mockElement(id) {
        if (!elements.has(id)) {
            elements.set(id, {
                id,
                value: '',
                innerText: '',
                innerHTML: '',
                className: '',
                style: {
                    display: '',
                    setProperty(prop, val) { this[prop] = val; }
                },
                classList: {
                    add() {},
                    remove() {}
                },
                children: [],
                appendChild(c) { this.children.push(c); },
                selected: false,
                closest: () => null,
                querySelectorAll: () => [],
                querySelector: () => null,
                addEventListener: () => {},
                focus: () => {}
            });
        }
        return elements.get(id);
    }

    const context = {
        console,
        setTimeout: () => {},
        clearTimeout: () => {},
        setInterval: () => {},
        clearInterval: () => {},
        window: {},
        localStorage: {
            getItem: (k) => storage.get(k) || null,
            setItem: (k, v) => storage.set(k, String(v)),
            removeItem: (k) => storage.delete(k)
        },
        sessionStorage: {
            getItem: () => 'mock-token',
            setItem: () => {},
            removeItem: () => {}
        },
        document: {
            getElementById: (id) => mockElement(id),
            body: {
                insertAdjacentHTML: () => {},
                appendChild: () => {},
                removeChild: () => {}
            },
            createElement: (tag) => ({
                tag,
                value: '',
                innerText: '',
                innerHTML: '',
                className: '',
                children: [],
                appendChild(c) { this.children.push(c); },
                closest: () => null,
                querySelectorAll: () => [],
                querySelector: () => null,
                addEventListener: () => {},
                click: () => {}
            }),
            querySelectorAll: () => [],
            querySelector: () => null
        },
        Blob: class { constructor(parts) { this.parts = parts; } },
        URL: {
            createObjectURL: () => 'blob:mock',
            revokeObjectURL: () => {}
        },
        showToast: () => {}
    };
    context.window = context;

    vm.createContext(context);
    vm.runInContext(script, context);

    // 1. Flash Sale CRUD
    assert.equal(typeof context.loadFlashSale, 'function');
    assert.equal(typeof context.openFlashSaleEditorModal, 'function');
    assert.equal(typeof context.saveFlashSaleForm, 'function');
    assert.equal(typeof context.deleteFlashSaleItem, 'function');
    assert.equal(typeof context.autoCalcFlashDiscount, 'function');

    const flashItems = context.loadFlashSale();
    assert.equal(flashItems.length, 3, 'Should have 3 default flash sale items');
    context.renderPromoFlashSaleTable();
    assert.ok(mockElement('promoFlashSaleTableBody').innerHTML.includes('CHEESE-BRIE-01'));

    // Test add new Flash Sale item
    mockElement('editFlashSaleIndex').value = '-1';
    mockElement('flashSaleSku').value = 'WINE-BORDEAUX-2018';
    mockElement('flashSaleName').value = 'Vang Đỏ Chateau Margaux 2018 750ml';
    mockElement('flashSaleOrigPrice').value = '1500000';
    mockElement('flashSalePrice').value = '990000';
    context.autoCalcFlashDiscount();
    assert.equal(mockElement('flashSaleDiscountPct').value, '-34%');

    mockElement('flashSaleTimeSlot').value = 'Tối 18:00 - 20:00';
    mockElement('flashSaleLimit').value = '20';
    mockElement('flashSaleSold').value = '0';
    mockElement('flashSaleStatus').value = 'Đang diễn ra';

    context.saveFlashSaleForm();
    let updatedFlash = context.loadFlashSale();
    assert.equal(updatedFlash.length, 4);
    assert.ok(updatedFlash.some(f => f.sku === 'WINE-BORDEAUX-2018'));

    // Test edit Flash Sale item
    context.openFlashSaleEditorModal(3);
    assert.equal(mockElement('flashSaleSku').value, 'WINE-BORDEAUX-2018');
    mockElement('flashSalePrice').value = '890000';
    context.autoCalcFlashDiscount();
    context.saveFlashSaleForm();
    updatedFlash = context.loadFlashSale();
    assert.equal(updatedFlash[3].flashPrice, 890000);

    // Test delete Flash Sale item
    context.confirm = () => true;
    context.deleteFlashSaleItem(3);
    updatedFlash = context.loadFlashSale();
    assert.equal(updatedFlash.length, 3);

    // 2. Gift Combos CRUD
    assert.equal(typeof context.loadGiftCombos, 'function');
    assert.equal(typeof context.openGiftComboEditorModal, 'function');
    assert.equal(typeof context.saveGiftComboForm, 'function');
    assert.equal(typeof context.deleteGiftComboItem, 'function');

    const giftCombos = context.loadGiftCombos();
    assert.equal(giftCombos.length, 3, 'Should have 3 default gift combos');
    context.renderPromoGiftCombosTable();
    assert.ok(mockElement('promoGiftCombosTableBody').innerHTML.includes('Tặng Túi Vải Canvas Annam Gourmet'));

    // Test add new Gift Combo
    mockElement('editGiftComboIndex').value = '-1';
    mockElement('giftComboName').value = 'Combo Tết Sum Vầy: Mua Hamper Tặng Hộp Trà Anh Quốc';
    mockElement('giftComboType').value = 'BOGO_PRODUCT';
    mockElement('giftComboCondition').value = 'Mua Giỏ Quà Tết Hamper VIP từ 2,000,000 ₫';
    mockElement('giftComboGift').value = '1 Hộp Trà Đen Twinings Hoàng Gia 100g';
    mockElement('giftComboValue').value = '150000';
    mockElement('giftComboGiven').value = '10';
    mockElement('giftComboLimit').value = '100';
    mockElement('giftComboStatus').value = 'Đang chạy';

    context.saveGiftComboForm();
    let updatedCombos = context.loadGiftCombos();
    assert.equal(updatedCombos.length, 4);

    // Test edit Gift Combo
    context.openGiftComboEditorModal(3);
    assert.equal(mockElement('giftComboName').value, 'Combo Tết Sum Vầy: Mua Hamper Tặng Hộp Trà Anh Quốc');
    mockElement('giftComboGiven').value = '15';
    context.saveGiftComboForm();
    updatedCombos = context.loadGiftCombos();
    assert.equal(updatedCombos[3].countGiven, 15);

    // Test delete Gift Combo
    context.deleteGiftComboItem(3);
    updatedCombos = context.loadGiftCombos();
    assert.equal(updatedCombos.length, 3);

    // 3. VIP Loyalty Tiers CRUD
    assert.equal(typeof context.loadVipTiers, 'function');
    assert.equal(typeof context.openVipTierEditorModal, 'function');
    assert.equal(typeof context.saveVipTierForm, 'function');
    assert.equal(typeof context.deleteVipTierItem, 'function');

    const vipTiers = context.loadVipTiers();
    assert.equal(vipTiers.length, 4, 'Should have 4 default VIP tiers');
    context.renderPromoVipTiers();
    assert.ok(mockElement('promoVipTiersContainer').innerHTML.includes('KIM CƯƠNG'));

    // Test add new VIP Tier
    mockElement('editVipTierIndex').value = '-1';
    mockElement('vipTierId').value = 'black_diamond';
    mockElement('vipTierName').value = 'Kim Cương Đen (Black Diamond)';
    mockElement('vipTierSpend').value = '> 100M';
    mockElement('vipTierPointRate').value = '7.0';
    mockElement('vipTierBillDiscount').value = '15';
    mockElement('vipTierPointNote').value = 'Tích 7% điểm. Phòng chờ VIP Lounge riêng và dịch vụ Sommelier tư vấn rượu vang.';
    mockElement('vipTierBenefits').value = 'Chiết khấu 15% toàn chuỗi, miễn phí giao hàng 2h';
    mockElement('vipTierStatus').value = 'OPEN';

    context.saveVipTierForm();
    let updatedTiers = context.loadVipTiers();
    assert.equal(updatedTiers.length, 5);

    // Test edit VIP Tier
    context.openVipTierEditorModal('black_diamond');
    assert.equal(mockElement('vipTierName').value, 'Kim Cương Đen (Black Diamond)');
    mockElement('vipTierBillDiscount').value = '18';
    context.saveVipTierForm();
    updatedTiers = context.loadVipTiers();
    const blackDiamond = updatedTiers.find(t => t.id === 'black_diamond');
    assert.equal(blackDiamond.billDiscount, 18);

    // Test delete VIP Tier
    context.deleteVipTierItem('black_diamond');
    updatedTiers = context.loadVipTiers();
    assert.equal(updatedTiers.length, 4);

    // 4. ROI Analytics CRUD & auto calculations
    assert.equal(typeof context.loadRoiData, 'function');
    assert.equal(typeof context.openRoiEditorModal, 'function');
    assert.equal(typeof context.saveRoiForm, 'function');
    assert.equal(typeof context.deleteRoiItem, 'function');
    assert.equal(typeof context.autoCalcRoiFields, 'function');

    const roiReports = context.loadRoiData();
    assert.equal(roiReports.length, 3, 'Should have 3 default ROI campaign reports');
    context.renderPromoRoiTable();
    assert.ok(mockElement('kpiRoiRevenue').innerText.includes('420'));
    assert.ok(mockElement('kpiRoiCost').innerText.includes('48'));
    assert.ok(mockElement('kpiRoiRatio').innerText.includes('%'));

    // Test add new ROI report with autoCalcRoiFields
    mockElement('editRoiIndex').value = '-1';
    mockElement('roiCampaignName').value = 'Lễ Hội Phô Mai Artisan & Vang Trắng';
    mockElement('roiOrders').value = '350';
    mockElement('roiRevenue').value = '120000000';
    mockElement('roiCost').value = '15000000';
    context.autoCalcRoiFields();
    assert.equal(mockElement('roiRatio').value, '700%');
    assert.equal(mockElement('roiRating').value, 'Xuất sắc ⭐⭐⭐');
    mockElement('roiNote').value = 'Lợi nhuận gộp tăng vọt do khách mua kèm set dao phô mai và thớt gỗ';

    context.saveRoiForm();
    let updatedRoi = context.loadRoiData();
    assert.equal(updatedRoi.length, 4);

    // Test edit ROI report
    context.openRoiEditorModal(3);
    assert.equal(mockElement('roiCampaignName').value, 'Lễ Hội Phô Mai Artisan & Vang Trắng');
    mockElement('roiOrders').value = '380';
    context.saveRoiForm();
    updatedRoi = context.loadRoiData();
    assert.equal(updatedRoi[3].orders, 380);

    // Test delete ROI report
    context.deleteRoiItem(3);
    updatedRoi = context.loadRoiData();
    assert.equal(updatedRoi.length, 3);
});

test('modal_promotions.html contains upgraded sub-module modals and comprehensive ERP creation fields', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'modal_promotions.html'), 'utf8');

    // 1. Flash Sale Modal: toolbar + action column
    assert.match(html, /id="promotionsFlashSaleModal"/);
    assert.match(html, /openFlashSaleEditorModal\(\)/);
    assert.match(html, /exportFlashSaleToExcel\(\)/);
    assert.match(html, /id="promoFlashSaleTableBody"/);

    // 2. Gift Combos Modal: toolbar + action column
    assert.match(html, /id="promotionsGiftCombosModal"/);
    assert.match(html, /openGiftComboEditorModal\(\)/);
    assert.match(html, /exportGiftCombosToExcel\(\)/);
    assert.match(html, /id="promoGiftCombosTableBody"/);

    // 3. VIP Tiers Modal: toolbar + dynamic container
    assert.match(html, /id="promotionsVipPointsModal"/);
    assert.match(html, /openVipTierEditorModal\(\)/);
    assert.match(html, /id="promoVipTiersContainer"/);

    // 4. ROI Analytics Modal: toolbar + KPI ids + action column
    assert.match(html, /id="promotionsRoiModal"/);
    assert.match(html, /openRoiEditorModal\(\)/);
    assert.match(html, /exportRoiToExcel\(\)/);
    assert.match(html, /id="kpiRoiRevenue"/);
    assert.match(html, /id="kpiRoiCost"/);
    assert.match(html, /id="kpiRoiIncremental"/);
    assert.match(html, /id="kpiRoiRatio"/);
    assert.match(html, /id="promoRoiTableBody"/);

    // 5. Four Sub-module Editor Modals
    assert.match(html, /id="flashSaleEditorModal"/);
    assert.match(html, /id="flashSaleSku"/);
    assert.match(html, /id="flashSaleOrigPrice"/);
    assert.match(html, /id="flashSalePrice"/);
    assert.match(html, /saveFlashSaleForm\(\)/);

    assert.match(html, /id="giftComboEditorModal"/);
    assert.match(html, /id="giftComboName"/);
    assert.match(html, /id="giftComboType"/);
    assert.match(html, /id="giftComboGift"/);
    assert.match(html, /saveGiftComboForm\(\)/);

    assert.match(html, /id="vipTierEditorModal"/);
    assert.match(html, /id="vipTierId"/);
    assert.match(html, /id="vipTierSpend"/);
    assert.match(html, /id="vipTierPointRate"/);
    assert.match(html, /saveVipTierForm\(\)/);

    assert.match(html, /id="roiEditorModal"/);
    assert.match(html, /id="roiCampaignName"/);
    assert.match(html, /id="roiRevenue"/);
    assert.match(html, /id="roiCost"/);
    assert.match(html, /saveRoiForm\(\)/);

    // 6. Detailed Promotion Wizard Builder fields
    assert.match(html, /id="newPromoCode"/);
    assert.match(html, /id="newPromoTargetAudience"/);
    assert.match(html, /id="newPromoBranchScope"/);
    assert.match(html, /id="newPromoMaxDiscountCap"/);
    assert.match(html, /id="newPromoTimeSchedule"/);
    assert.match(html, /id="newPromoDayOfWeek"/);
    assert.match(html, /id="newPromoUsageLimit"/);
    assert.match(html, /id="newPromoPosFooterNote"/);
});

