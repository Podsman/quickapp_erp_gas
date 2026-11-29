const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

class MockRange {
    constructor(sheet, row, column, rows = 1, columns = 1) {
        Object.assign(this, { sheet, row, column, rows, columns });
    }

    getValues() {
        return Array.from({ length: this.rows }, (_, rowOffset) =>
            Array.from({ length: this.columns }, (_, columnOffset) =>
                this.sheet.values[this.row - 1 + rowOffset]?.[this.column - 1 + columnOffset] ?? ''
            )
        );
    }

    setValues(values) {
        values.forEach((row, rowOffset) => {
            const targetRow = this.row - 1 + rowOffset;
            if (!this.sheet.values[targetRow]) this.sheet.values[targetRow] = [];
            row.forEach((value, columnOffset) => {
                this.sheet.values[targetRow][this.column - 1 + columnOffset] = value;
            });
        });
        return this;
    }

    setFontWeight() { return this; }
    setBackground() { return this; }
    setFontColor() { return this; }
}

class MockSheet {
    constructor() { this.values = []; }
    getLastRow() { return this.values.length; }
    getLastColumn() { return Math.max(0, ...this.values.map(row => row.length)); }
    getRange(row, column, rows = 1, columns = 1) {
        return new MockRange(this, row, column, rows, columns);
    }
    getDataRange() {
        return new MockRange(this, 1, 1, this.getLastRow(), this.getLastColumn());
    }
    appendRow(row) { this.values.push(row.slice()); }
    deleteRow(row) { this.values.splice(row - 1, 1); }
}

class MockSpreadsheet {
    constructor() {
        this.sheets = new Map();
        const master = this.insertSheet('MasterData');
        master.appendRow(['Product ID', 'Product Name', 'Inventory Unit', 'Hanoi Price', 'HCM Price']);
        master.appendRow(['SKU-01', 'Seasonal item', 'EA', 100, 120]);
        const branches = this.insertSheet('RetailPOSBranches');
        branches.appendRow(['Branch', 'Warehouse', 'PriceRegion', 'Enabled', 'AllowedRegisters']);
        branches.appendRow(['BR-1', 'WH-1', 'HN', true, 'REG-1']);
    }
    getSheetByName(name) { return this.sheets.get(name) || null; }
    insertSheet(name) {
        const sheet = new MockSheet();
        this.sheets.set(name, sheet);
        return sheet;
    }
}

function createHarness() {
    let activeSpreadsheet = new MockSpreadsheet();
    const context = {
        console,
        Logger: { log() {} },
        getPurchaseSpreadsheet_() { return activeSpreadsheet; },
        purchaseRequireActor_(token, allowedRoles) {
            const role = token === 'admin-token' ? 'admin' : token === 'manager-token' ? 'manager' :
                token === 'cashier-token' ? 'cashier' : '';
            if (!role) throw new Error('UNAUTHENTICATED: Sign in is required.');
            if (allowedRoles && !allowedRoles.includes(role)) throw new Error('FORBIDDEN: Role is not allowed.');
            return {
                username: role,
                role,
                store: 'BR-1',
                allowedStores: role === 'admin' ? ['ALL'] : ['BR-1'],
                isGlobal: role === 'admin'
            };
        },
        getMasterDataSheet_() { return activeSpreadsheet.getSheetByName('MasterData'); },
        getSystemConfig() { return { country: 'VN', functionalCurrency: 'VND' }; },
        taxResolveFunctionalCurrency_(_country, config) { return config.functionalCurrency; },
        getSystemTimeZone_() { return 'UTC'; },
        Utilities: { getUuid() { return '00000000-0000-4000-8000-000000000001'; } },
        LockService: {
            getScriptLock() { return { waitLock() {}, releaseLock() {} }; }
        }
    };
    vm.createContext(context);
    const loyaltySource = fs.readFileSync(path.join(__dirname, '..', 'promotion_loyalty_backend.gs'), 'utf8');
    const retailPosSource = fs.readFileSync(path.join(__dirname, '..', 'retail_pos_backend.gs'), 'utf8');
    const flashSaleSource = fs.readFileSync(path.join(__dirname, '..', 'promotion_flash_sale_backend.gs'), 'utf8');
    const giftSource = fs.readFileSync(path.join(__dirname, '..', 'promotion_gift_backend.gs'), 'utf8');
    const code = fs.readFileSync(path.join(__dirname, '..', 'code.gs'), 'utf8');
    const start = code.indexOf('const FLASH_SALE_SHEET');
    const end = code.indexOf('// --- HÀM TÍNH TỒN KHO', start);
    assert.ok(start >= 0 && end > start, 'promotion submodule API block should be present');
    vm.runInContext(retailPosSource + '\n' + flashSaleSource + '\n' + giftSource + '\n' + loyaltySource + '\n' + code.slice(start, end), context);
    return {
        context,
        get spreadsheet() { return activeSpreadsheet; },
        useSpreadsheet(spreadsheet) { activeSpreadsheet = spreadsheet; }
    };
}

const flashSale = (overrides = {}) => ({
    sku: 'SKU-01',
    flashPrice: 80,
    startDate: '2020-01-01',
    endDate: '2099-12-31',
    startTime: '10:00',
    endTime: '12:00',
    weekdays: '1,2,3,4,5,6,7',
    branchScope: 'BR-1',
    limit: 10,
    status: 'OPEN',
    ...overrides
});

const giftCombo = (overrides = {}) => ({
    name: 'Gift offer',
    comboType: 'MIN_SPEND',
    minimumSpend: 500,
    giftSku: 'SKU-01',
    giftQuantity: 1,
    limit: 10,
    branchScope: 'BR-1',
    startDate: '2020-01-01',
    endDate: '2099-12-31',
    priority: 1,
    status: 'OPEN',
    ...overrides
});

const roiReport = (overrides = {}) => ({
    name: 'Campaign report',
    orders: 10,
    revenue: 1000,
    cost: 100,
    roi: '999999%',
    rating: 'Good',
    note: '',
    ...overrides
});

test('promotion submodule reads require authentication and return tenant-backed empty arrays', () => {
    const { context, spreadsheet, useSpreadsheet } = createHarness();

    assert.equal(context.getPromotionSubmodulesData('').success, false);
    const empty = context.getPromotionSubmodulesData('cashier-token');
    assert.equal(empty.success, true);
    assert.equal(empty.flashSale.length, 0);
    assert.equal(empty.giftCombos.length, 0);
    assert.equal(empty.vipTiers.length, 0);
    assert.equal(empty.roiReports.length, 0);

    const otherTenant = new MockSpreadsheet();
    useSpreadsheet(otherTenant);
    const otherEmpty = context.getPromotionSubmodulesData('manager-token');
    assert.equal(otherEmpty.flashSale.length, 0);
    assert.equal(otherEmpty.giftCombos.length, 0);
    assert.equal(otherEmpty.roiReports.length, 0);
    assert.equal(spreadsheet.getSheetByName('Promo_FlashSale').getLastRow(), 1);
});

test('legacy Flash Sale rows are preserved but remain inactive until converted', () => {
    const { context, useSpreadsheet } = createHarness();
    const legacyTenant = new MockSpreadsheet();
    const flashSheet = legacyTenant.insertSheet('Promo_FlashSale');
    flashSheet.appendRow([
        'STT', 'Mã SKU', 'Tên mặt hàng Flash Sale', 'Giá gốc', 'Giá Flash Sale',
        'Mức giảm', 'Khung giờ vàng', 'Đã bán', 'Giới hạn', 'Trạng thái'
    ]);
    flashSheet.appendRow([1, 'SKU-01', 'Seasonal item', 100, 80, '-20%', 'Lunch', 7, 10, 'OPEN']);
    useSpreadsheet(legacyTenant);

    const result = context.getPromotionSubmodulesData('manager-token');
    assert.equal(result.success, true);
    assert.equal(result.flashSale.length, 1);
    assert.equal(result.flashSale[0].status, 'CLOSE');
    assert.equal(result.flashSale[0].migrationRequired, true);
    assert.equal(result.flashSale[0].sold, 0, 'legacy editable sold counts are not used as transaction quota');
    assert.equal(flashSheet.getLastColumn(), 18);
    assert.equal(flashSheet.values[1][6], 'Lunch', 'legacy schedule text remains available for review');
});

test('Flash Sale writes are role-gated, validated, unique, and preserve server-owned sold counts', () => {
    const { context, spreadsheet } = createHarness();

    assert.equal(context.saveFlashSaleItem('cashier-token', flashSale()).code, 'FORBIDDEN');
    assert.equal(context.deleteFlashSaleItem('cashier-token', 'SKU-01').code, 'FORBIDDEN');
    assert.equal(context.saveFlashSaleItem('manager-token', flashSale({ flashPrice: 0 })).code, 'INVALID_FLASH_SALE_PRICE');
    assert.equal(context.saveFlashSaleItem('manager-token', flashSale({ branchScope: 'BR-2' })).code, 'FLASH_SALE_BRANCH_FORBIDDEN');

    const saved = context.saveFlashSaleItem('manager-token', flashSale());
    assert.equal(saved.success, true);
    assert.equal(saved.item.campaignId.startsWith('FS-'), true);
    assert.equal(saved.item.currencyCode, 'VND');
    const sheet = spreadsheet.getSheetByName('Promo_FlashSale');
    sheet.getRange(2, 8).setValues([[4]]);

    const updated = context.saveFlashSaleItem('manager-token', flashSale({
        campaignId: saved.item.campaignId,
        flashPrice: 70
    }));
    assert.equal(updated.success, true);
    assert.equal(updated.item.name, 'Seasonal item');
    assert.equal(updated.item.flashPrice, 70);
    assert.equal(updated.item.sold, 0, 'legacy editable sold values must not authorize quota usage');
    assert.equal(sheet.getLastRow(), 2);
    assert.equal(sheet.getLastColumn(), 18);

    assert.equal(context.deleteFlashSaleItem('manager-token', saved.item.campaignId).success, true);
    assert.equal(sheet.getLastRow(), 1);
});

test('gift rules are structured, manager-only, stable, and preserve issued counters', () => {
    const { context, spreadsheet } = createHarness();

    assert.equal(context.saveGiftComboItem('cashier-token', giftCombo()).code, 'FORBIDDEN');
    const gift = context.saveGiftComboItem('manager-token', giftCombo());
    assert.equal(gift.success, true);
    assert.equal(gift.item.campaignId.startsWith('GIFT-'), true);
    assert.equal(context.saveGiftComboItem('manager-token', giftCombo({ campaignId: gift.item.campaignId, name: 'Renamed offer' }), 'Gift offer').success, true);
    const giftSheet = spreadsheet.getSheetByName('Promo_GiftCombos');
    assert.equal(giftSheet.getLastRow(), 2);
    assert.equal(giftSheet.values[1][1], 'Renamed offer');
    assert.equal(giftSheet.getLastColumn(), 20);
    assert.equal(giftSheet.values[1][9], gift.item.campaignId);
    assert.equal(context.saveGiftComboItem('manager-token', giftCombo({ comboType: 'BUY_QTY', triggerSku: 'SKU-01', buyQuantity: 2 })).success, true);
    assert.equal(context.deleteGiftComboItem('cashier-token', 'Renamed offer').code, 'FORBIDDEN');

    assert.equal(context.saveRoiCampaignItem('cashier-token', roiReport()).code, 'FORBIDDEN');
    const roi = context.saveRoiCampaignItem('manager-token', roiReport());
    assert.equal(roi.success, true);
    assert.equal(roi.item.roi, '900%');
    assert.equal(context.saveRoiCampaignItem('manager-token', roiReport({ name: 'Renamed report' }), 'Campaign report').success, true);
    const roiSheet = spreadsheet.getSheetByName('Promo_ROI');
    assert.equal(roiSheet.getLastRow(), 2);
    assert.equal(roiSheet.values[1][1], 'Renamed report');
    assert.equal(context.deleteRoiCampaignItem('manager-token', 'Renamed report').success, true);
    assert.equal(roiSheet.getLastRow(), 1);
});

test('legacy free-text gift offers are preserved but cannot be used at POS', () => {
    const { context, useSpreadsheet } = createHarness();
    const legacyTenant = new MockSpreadsheet();
    const sheet = legacyTenant.insertSheet('Promo_GiftCombos');
    sheet.appendRow([
        'STT', 'Tên chương trình combo', 'Loại combo', 'Điều kiện áp dụng',
        'Sản phẩm quà tặng đính kèm', 'Trị giá quà', 'Đã tặng', 'Hạn mức', 'Trạng thái'
    ]);
    sheet.appendRow([1, 'Old offer', 'BOGO', 'Buy two', 'Free item', 100, 4, 20, 'OPEN']);
    useSpreadsheet(legacyTenant);

    const result = context.getPromotionSubmodulesData('manager-token');
    assert.equal(result.success, true);
    assert.equal(result.giftCombos[0].migrationRequired, true);
    assert.equal(result.giftCombos[0].status, 'CLOSE');
    assert.equal(sheet.getLastColumn(), 20);
    assert.equal(sheet.values[1][3], 'Buy two');
});
