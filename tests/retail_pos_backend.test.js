const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

class MockRange {
    constructor(sheet, row, column, numRows = 1, numColumns = 1) {
        Object.assign(this, { sheet, row, column, numRows, numColumns });
    }

    getValues() {
        return Array.from({ length: this.numRows }, (_, rowOffset) =>
            Array.from({ length: this.numColumns }, (_, columnOffset) =>
                this.sheet.values[this.row - 1 + rowOffset]?.[this.column - 1 + columnOffset] ?? ''
            )
        );
    }

    setValues(values) {
        if (this.sheet.failNextWrite) {
            this.sheet.failNextWrite = false;
            throw new Error('Injected sheet write failure');
        }
        values.forEach((row, rowOffset) => {
            const targetRow = this.row - 1 + rowOffset;
            if (!this.sheet.values[targetRow]) this.sheet.values[targetRow] = [];
            row.forEach((value, columnOffset) => {
                this.sheet.values[targetRow][this.column - 1 + columnOffset] = value;
            });
        });
    }

    setValue(value) {
        this.setValues([[value]]);
    }
}

class MockSheet {
    constructor(name) {
        this.name = name;
        this.values = [];
        this.failNextWrite = false;
    }

    getLastRow() { return this.values.length; }
    getLastColumn() { return Math.max(0, ...this.values.map(row => row.length)); }
    getRange(row, column, numRows = 1, numColumns = 1) {
        return new MockRange(this, row, column, numRows, numColumns);
    }
    getDataRange() {
        return new MockRange(this, 1, 1, this.getLastRow(), this.getLastColumn());
    }
    appendRow(row) {
        if (this.failNextWrite) {
            this.failNextWrite = false;
            throw new Error('Injected sheet append failure');
        }
        this.values.push(row.slice());
    }
}

class MockSpreadsheet {
    constructor() {
        this.sheets = new Map();
        const users = this.insertSheet('Users');
        users.appendRow(Array.from({ length: 37 }, (_, index) => `Column${index}`));
        this.addUser('cashier', 'cashier', 'RGSTBP', 'RGSTBP');
        this.addUser('admin', 'admin', '', 'ALL');
        this.addUser('manager', 'manager', 'RGSTBP', 'RGSTBP');

        const master = this.insertSheet('MasterData');
        master.appendRow(['Product ID', 'Product Name', 'Inventory Unit', 'Hanoi Price', 'HCM Price', 'Category']);
        master.appendRow(['SKU-1', 'Test item', 'EA', 1000, 1200, 'Food']);
        master.appendRow(['SKU-2', 'Gift item', 'EA', 400, 500, 'Food']);
    }

    addUser(username, role, store, allowedStores) {
        const row = Array(37).fill('');
        row[0] = username;
        row[2] = role;
        row[4] = store;
        row[14] = 'active';
        row[36] = allowedStores;
        this.getSheetByName('Users').appendRow(row);
    }

    getSheetByName(name) { return this.sheets.get(name) || null; }
    insertSheet(name) {
        const sheet = new MockSheet(name);
        this.sheets.set(name, sheet);
        return sheet;
    }
}

function createHarness() {
    const spreadsheet = new MockSpreadsheet();
    const cache = new Map();
    let uuid = 0;
    const context = {
        console,
        Date,
        Math,
        JSON,
        String,
        Number,
        Array,
        Object,
        RegExp,
        isFinite,
        Logger: { log() {} },
        Utilities: {
            DigestAlgorithm: { SHA_256: 'SHA_256' },
            Charset: { UTF_8: 'UTF-8' },
            computeDigest(_algorithm, value) {
                return Array.from(crypto.createHash('sha256').update(String(value)).digest());
            },
            base64EncodeWebSafe(bytes) {
                return Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
            },
            getUuid() {
                uuid++;
                return `00000000-0000-4000-8000-${String(uuid).padStart(12, '0')}`;
            },
            formatDate(date, _timezone, format) {
                const part = value => String(value).padStart(2, '0');
                if (format === 'yyyy-MM-dd') {
                    return `${date.getUTCFullYear()}-${part(date.getUTCMonth() + 1)}-${part(date.getUTCDate())}`;
                }
                if (format === 'u') return String(date.getUTCDay() || 7);
                if (format === 'HH:mm') return `${part(date.getUTCHours())}:${part(date.getUTCMinutes())}`;
                return `${date.getUTCFullYear()}${part(date.getUTCMonth() + 1)}${part(date.getUTCDate())}-${part(date.getUTCHours())}${part(date.getUTCMinutes())}${part(date.getUTCSeconds())}`;
            }
        },
        CacheService: {
            getScriptCache() {
                return {
                    put(key, value) { cache.set(key, value); },
                    get(key) { return cache.get(key) || null; },
                    remove(key) { cache.delete(key); }
                };
            }
        },
        LockService: {
            getScriptLock() {
                return { waitLock() {}, releaseLock() {} };
            }
        },
        SpreadsheetApp: {
            getActiveSpreadsheet() { return spreadsheet; }
        },
        Session: { getScriptTimeZone() { return 'UTC'; } },
        getSystemConfig() { return { country: 'VN', functionalCurrency: 'VND' }; },
        taxResolveFunctionalCurrency_(_country, config) { return config.functionalCurrency; },
        taxCurrencyDecimalDigits_(currencyCode) { return currencyCode === 'VND' ? 0 : 2; },
        getSystemTimeZone_() { return 'UTC'; },
        getDiscountConfigSheet_() {
            let sheet = spreadsheet.getSheetByName('discountConfig');
            if (!sheet) {
                sheet = spreadsheet.insertSheet('discountConfig');
                sheet.appendRow([
                    'STT', 'Tên chương trình', 'Loại (PERCENT/FIXED)', 'Giá trị',
                    'Danh mục áp dụng', 'Từ ngày', 'Đến ngày',
                    'Trạng thái (OPEN/CLOSE)', 'Đơn tối thiểu'
                ]);
            }
            return sheet;
        },
        getMasterDataSheet_() { return spreadsheet.getSheetByName('MasterData'); }
    };
    vm.createContext(context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'activation_backend.gs'), 'utf8'), context);
    context.quickappActivationHasActiveBinding_ = () => true;
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'purchase_backend.gs'), 'utf8'), context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'promotion_campaign_backend.gs'), 'utf8'), context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'retail_pos_backend.gs'), 'utf8'), context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'promotion_flash_sale_backend.gs'), 'utf8'), context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'promotion_gift_backend.gs'), 'utf8'), context);
    const submoduleSource = fs.readFileSync(path.join(__dirname, '..', 'code.gs'), 'utf8');
    const submoduleStart = submoduleSource.indexOf('const FLASH_SALE_SHEET');
    const submoduleEnd = submoduleSource.indexOf('// --- HÀM TÍNH TỒN KHO', submoduleStart);
    assert.ok(submoduleStart >= 0 && submoduleEnd > submoduleStart);
    vm.runInContext(submoduleSource.slice(submoduleStart, submoduleEnd), context);
    const cashierToken = context.createPurchaseSession_('cashier', 'WEB-aaaaaaaaaaaaaaaa');
    const adminToken = context.createPurchaseSession_('admin', 'WEB-aaaaaaaaaaaaaaaa');
    const managerToken = context.createPurchaseSession_('manager', 'WEB-aaaaaaaaaaaaaaaa');
    assert.equal(context.setupRetailPosSheets(adminToken).success, true);

    assert.equal(context.saveRetailPosBranchConfig({
        branch: 'RGSTBP', warehouse: 'RGSTBP', priceRegion: 'HCM',
        registers: ['REG-01'], enabled: true
    }, adminToken).success, true);
    spreadsheet.getSheetByName('RetailPOSTaxRates').appendRow([
        1, 'TAX-1', 'SKU-1', 10, '2020-01-01', '', 'STANDARD', 'Test basis', true, 'admin', new Date()
    ]);
    spreadsheet.getSheetByName('RetailPOSTaxRates').appendRow([
        1, 'TAX-2', 'SKU-2', 10, '2020-01-01', '', 'STANDARD', 'Test basis', true, 'admin', new Date()
    ]);
    spreadsheet.getSheetByName('WarehouseLog').appendRow([
        new Date(), 'IMPORT', 'SKU-1', 'Test item', 'EA', 10, 'admin', 'RGSTBP',
        '', '', '', 'DONE', ''
    ]);
    spreadsheet.getSheetByName('WarehouseLog').appendRow([
        new Date(), 'IMPORT', 'SKU-2', 'Gift item', 'EA', 5, 'admin', 'RGSTBP',
        '', '', '', 'DONE', ''
    ]);
    return { context, spreadsheet, cashierToken, adminToken, managerToken };
}

function checkoutPayload(overrides = {}) {
    return {
        branch: 'RGSTBP',
        register: 'REG-01',
        customerName: 'Walk-in',
        items: [{ sku: 'SKU-1', quantity: 2 }],
        billDiscount: 0,
        payment: { method: 'CASH', amountReceived: 2700 },
        idempotencyKey: crypto.randomUUID(),
        ...overrides
    };
}

function saveTestPromotion(context, adminToken, overrides = {}) {
    return context.promotionCampaignSave_(adminToken, {
        name: 'Test campaign',
        code: 'TEST-PROMO',
        type: 'PERCENT',
        value: 10,
        category: 'ALL',
        fromDate: '2020-01-01',
        toDate: '2099-12-31',
        status: 'OPEN',
        minOrder: 0,
        targetAudience: 'ALL',
        branchScope: 'ALL',
        maxCap: 0,
        timeSchedule: 'ALL_DAY',
        dayOfWeek: 'EVERYDAY',
        usageLimit: 0,
        currencyCode: 'VND',
        ...overrides
    });
}

function saveTestFlashSale(context, adminToken, overrides = {}) {
    return context.saveFlashSaleItem(adminToken, {
        sku: 'SKU-1',
        flashPrice: 800,
        startDate: '2020-01-01',
        endDate: '2099-12-31',
        startTime: '00:00',
        endTime: '23:59',
        weekdays: '1,2,3,4,5,6,7',
        branchScope: 'RGSTBP',
        limit: 2,
        status: 'OPEN',
        ...overrides
    });
}

test('setup requires admin and creates versioned POS sheets', () => {
    const { context, cashierToken, spreadsheet } = createHarness();
    const denied = context.setupRetailPosSheets(cashierToken);
    assert.equal(denied.success, false);
    assert.equal(denied.code, 'FORBIDDEN');
    assert.equal(spreadsheet.getSheetByName('RetailPOSSales').values[0][1], 'SaleId');

    const lineSheet = spreadsheet.getSheetByName('RetailPOSSaleLines');
    lineSheet.values[0] = lineSheet.values[0].slice(0, 15);
    assert.equal(context.setupRetailPosSheets(context.createPurchaseSession_('admin', 'WEB-aaaaaaaaaaaaaaaa')).success, true);
    assert.equal(lineSheet.getLastColumn(), 20, 'the new Marketing snapshots append without reordering legacy columns');
    assert.equal(lineSheet.values[0][14], 'GrossAmount');
    assert.equal(lineSheet.values[0][15], 'MarketingType');
    assert.equal(lineSheet.values[0][19], 'MarketingCampaignName');
});

test('Flash Sale is priced by server, snapshotted on completed sale, and consumes quota once', () => {
    const { context, cashierToken, adminToken, spreadsheet } = createHarness();
    const saved = saveTestFlashSale(context, adminToken);
    assert.equal(saved.success, true);

    const payload = checkoutPayload();
    const firstQuote = context.quoteRetailPosSale(payload, cashierToken);
    assert.equal(firstQuote.success, true);
    assert.equal(firstQuote.data.subtotal, 2400);
    assert.equal(firstQuote.data.lineDiscounts, 800);
    assert.equal(firstQuote.data.flashSaleDiscount, 800);
    assert.equal(firstQuote.data.total, 1600);
    assert.equal(firstQuote.data.lines[0].appliedUnitPrice, 800);
    assert.equal(firstQuote.data.lines[0].flashSale.campaignId, saved.item.campaignId);
    assert.equal(context.quoteRetailPosSale(payload, cashierToken).success, true, 'quotes must not consume campaign quota');

    const completed = context.submitRetailPosSale(payload, cashierToken);
    assert.equal(completed.success, true, JSON.stringify(completed));
    const lines = spreadsheet.getSheetByName('RetailPOSSaleLines');
    const headers = lines.values[0];
    const row = lines.values[1];
    assert.equal(row[headers.indexOf('MarketingType')], 'FLASH_SALE');
    assert.equal(row[headers.indexOf('MarketingCampaignId')], saved.item.campaignId);
    assert.equal(row[headers.indexOf('ListUnitPrice')], 1200);
    assert.equal(row[headers.indexOf('PromotionDiscount')], 800);
    assert.equal(context.quoteRetailPosSale(checkoutPayload({ items: [{ sku: 'SKU-1', quantity: 1 }] }), cashierToken).code,
        'FLASH_SALE_LIMIT_REACHED');

    const replay = context.submitRetailPosSale(payload, cashierToken);
    assert.equal(replay.success, true);
    assert.equal(replay.data.replayed, true);
    assert.equal(lines.getLastRow(), 2);
});

test('Flash Sale rejects voucher and manual discount stacking', () => {
    const { context, cashierToken, adminToken } = createHarness();
    assert.equal(saveTestPromotion(context, adminToken).success, true);
    assert.equal(saveTestFlashSale(context, adminToken).success, true);
    const manualLine = context.quoteRetailPosSale(checkoutPayload({
        items: [{ sku: 'SKU-1', quantity: 2, discountAmount: 10 }]
    }), cashierToken);
    assert.equal(manualLine.code, 'PROMOTION_STACKING_FORBIDDEN');
    const manualBill = context.quoteRetailPosSale(checkoutPayload({ billDiscount: 10 }), cashierToken);
    assert.equal(manualBill.code, 'PROMOTION_STACKING_FORBIDDEN');
    const voucher = context.quoteRetailPosSale(checkoutPayload({ voucherCode: 'TEST-PROMO' }), cashierToken);
    assert.equal(voucher.code, 'PROMOTION_STACKING_FORBIDDEN');
});

test('Flash Sale schedule uses company-local dates, weekdays, overnight windows, and branch scope', () => {
    const { context } = createHarness();
    const rule = {
        campaignId: 'FS-TEST',
        status: 'OPEN',
        startDate: '2026-03-02',
        endDate: '2026-03-06',
        startTime: '22:00',
        endTime: '02:00',
        weekdays: '1',
        branchScope: 'RGSTBP',
        flashPrice: 800,
        limit: 10,
        currencyCode: 'VND'
    };

    assert.equal(context.promotionFlashSaleIsEligible_(rule, 'RGSTBP', new Date('2026-03-03T01:00:00Z'), 'UTC'), true);
    assert.equal(context.promotionFlashSaleIsEligible_(rule, 'OTHER', new Date('2026-03-03T01:00:00Z'), 'UTC'), false);
    assert.equal(context.promotionFlashSaleIsEligible_(rule, 'RGSTBP', new Date('2026-03-03T02:00:00Z'), 'UTC'), false);
    assert.equal(context.promotionFlashSaleIsEligible_(rule, 'RGSTBP', new Date('2026-03-04T01:00:00Z'), 'UTC'), false);
});

test('Flash Sale returns keep the completed sale price after campaign edits', () => {
    const { context, cashierToken, adminToken } = createHarness();
    const saleRule = saveTestFlashSale(context, adminToken);
    assert.equal(saleRule.success, true);
    const sale = context.submitRetailPosSale(checkoutPayload(), cashierToken);
    assert.equal(sale.success, true);
    assert.equal(sale.data.total, 1600);

    const changedRule = saveTestFlashSale(context, adminToken, {
        campaignId: saleRule.item.campaignId,
        flashPrice: 700
    });

    assert.equal(changedRule.success, true);
    const returnQuote = context.quoteRetailPosReturn({
        saleId: sale.data.saleId,
        items: [{ saleLineId: '1', quantity: 1, restockable: true }]
    }, cashierToken);
    assert.equal(returnQuote.success, true);
    assert.equal(returnQuote.data.refundTotal, 800);
});

test('branch configuration is admin-only and validates register scope', () => {
    const { context, cashierToken, adminToken, spreadsheet } = createHarness();
    const denied = context.saveRetailPosBranchConfig({
        branch: 'RGSHN', warehouse: 'RGSHN', priceRegion: 'HN', registers: ['REG-02']
    }, cashierToken);
    assert.equal(denied.success, false);
    assert.equal(denied.code, 'FORBIDDEN');

    const invalid = context.saveRetailPosBranchConfig({
        branch: 'RGSHN', warehouse: 'RGSHN', priceRegion: 'OTHER', registers: []
    }, adminToken);
    assert.equal(invalid.success, false);
    assert.equal(invalid.code, 'INVALID_BRANCH_CONFIGURATION');
    assert.equal(spreadsheet.getSheetByName('RetailPOSBranches').getLastRow(), 2);
});

test('eligible gift rules add a free gift line, issue stock once, and consume server quota', () => {
    const { context, cashierToken, managerToken, spreadsheet } = createHarness();
    const gift = context.saveGiftComboItem(managerToken, {
        name: 'Spend and receive',
        comboType: 'MIN_SPEND',
        minimumSpend: 2000,
        giftSku: 'SKU-2',
        giftQuantity: 1,
        limit: 1,
        branchScope: 'RGSTBP',
        startDate: '2020-01-01',
        endDate: '2099-12-31',
        priority: 1,
        status: 'OPEN'
    });
    assert.equal(gift.success, true);

    const payload = checkoutPayload();
    const quote = context.quoteRetailPosSale(payload, cashierToken);
    assert.equal(quote.success, true);
    assert.equal(quote.data.giftOffer.campaignId, gift.item.campaignId);
    assert.equal(quote.data.giftOffer.quantity, 1);
    assert.equal(quote.data.total, 2400);
    assert.equal(quote.data.giftPromotionDiscount, 500);
    const giftLine = quote.data.lines.find(line => line.marketingType === 'GIFT');
    assert.equal(giftLine.sku, 'SKU-2');
    assert.equal(giftLine.total, 0);

    const sale = context.submitRetailPosSale(payload, cashierToken);
    assert.equal(sale.success, true);
    assert.equal(sale.data.giftOffer.campaignId, gift.item.campaignId);
    const saleLines = spreadsheet.getSheetByName('RetailPOSSaleLines').values.slice(1);
    const savedGiftLine = saleLines.find(line => line[15] === 'GIFT');
    assert.equal(savedGiftLine[3], 'SKU-2');
    assert.equal(savedGiftLine[16], gift.item.campaignId);
    assert.equal(savedGiftLine[19], 'Spend and receive');
    const giftIssue = spreadsheet.getSheetByName('WarehouseLog').values.find(row =>
        row[1] === 'EXPORT' && row[2] === 'SKU-2' && row[8] === sale.data.saleId);
    assert.equal(giftIssue[5], 1);

    const exhausted = context.quoteRetailPosSale(checkoutPayload(), cashierToken);
    assert.equal(exhausted.success, true);
    assert.equal(exhausted.data.giftOffer, null);
});

test('gift checkout rejects insufficient gift stock and incompatible discount stacking', () => {
    const { context, cashierToken, managerToken } = createHarness();
    const saved = context.saveGiftComboItem(managerToken, {
        name: 'Buy one gift six',
        comboType: 'MIN_SPEND',
        minimumSpend: 1000,
        giftSku: 'SKU-2',
        giftQuantity: 6,
        limit: 10,
        branchScope: 'RGSTBP',
        startDate: '2020-01-01',
        endDate: '2099-12-31',
        priority: 1,
        status: 'OPEN'
    });
    assert.equal(saved.success, true);
    const stockShort = context.quoteRetailPosSale(checkoutPayload(), cashierToken);
    assert.equal(stockShort.success, false);
    assert.equal(stockShort.code, 'INSUFFICIENT_STOCK');

    const stacking = context.quoteRetailPosSale(checkoutPayload({ billDiscount: 10 }), cashierToken);
    assert.equal(stacking.success, false);
    assert.equal(stacking.code, 'PROMOTION_STACKING_FORBIDDEN');
});

test('gift stock issue is idempotent and a completed return restocks the original gift SKU', () => {
    const { context, cashierToken, managerToken, spreadsheet } = createHarness();
    const saved = context.saveGiftComboItem(managerToken, {
        name: 'Gift with purchase',
        comboType: 'MIN_SPEND',
        minimumSpend: 1000,
        giftSku: 'SKU-2',
        giftQuantity: 1,
        limit: 10,
        branchScope: 'RGSTBP',
        startDate: '2020-01-01',
        endDate: '2099-12-31',
        priority: 1,
        status: 'OPEN'
    });
    assert.equal(saved.success, true);
    const payload = checkoutPayload();
    const sale = context.submitRetailPosSale(payload, cashierToken);
    assert.equal(sale.success, true);
    const rowCountAfterSale = spreadsheet.getSheetByName('WarehouseLog').getLastRow();
    const replay = context.submitRetailPosSale(payload, cashierToken);
    assert.equal(replay.success, true);
    assert.equal(replay.data.replayed, true);
    assert.equal(spreadsheet.getSheetByName('WarehouseLog').getLastRow(), rowCountAfterSale);

    const quotedReturn = context.quoteRetailPosReturn({
        saleId: sale.data.saleId,
        items: [{ saleLineId: '2', quantity: 1 }]
    }, cashierToken);
    assert.equal(quotedReturn.success, true);
    assert.equal(quotedReturn.data.refundTotal, 0);
    const requested = context.submitRetailPosReturn({
        saleId: sale.data.saleId,
        items: [{ saleLineId: '2', quantity: 1, restockable: true }],
        idempotencyKey: crypto.randomUUID(),
        reason: 'OTHER'
    }, cashierToken);
    assert.equal(requested.success, true);
    const completed = context.completeRetailPosReturn({
        returnId: requested.data.returnId,
        refundMethod: 'CASH',
        refundReference: '',
        restockableLineIds: ['2']
    }, managerToken);
    assert.equal(completed.success, true, JSON.stringify(completed));
    const restock = spreadsheet.getSheetByName('WarehouseLog').values.find(row =>
        row[1] === 'RETURN' && row[2] === 'SKU-2' && row[8] === requested.data.returnId);
    assert.equal(restock[5], 1);
});

test('campaign management requires an authorized role and enforces manager branch scope', () => {
    const { context, cashierToken, adminToken, managerToken } = createHarness();
    assert.throws(
        () => context.promotionCampaignSave_(cashierToken, { name: 'Cashier campaign' }),
        error => error && error.code === 'FORBIDDEN'
    );
    const globalCampaign = saveTestPromotion(context, adminToken, { code: 'GLOBAL-ADMIN' });
    assert.throws(
        () => context.promotionCampaignSave_(managerToken, Object.assign({}, globalCampaign.data, { branchScope: 'RGSTBP' })),
        /BRANCH_FORBIDDEN/
    );
    assert.throws(
        () => saveTestPromotion(context, managerToken, { branchScope: 'ALL' }),
        /BRANCH_FORBIDDEN/
    );
    const scoped = saveTestPromotion(context, managerToken, {
        code: 'BRANCH-PROMO',
        branchScope: 'RGSTBP'
    });
    assert.equal(scoped.success, true);
    const visibleCampaigns = Array.from(context.promotionCampaignList_(managerToken), campaign => campaign.code).sort();
    assert.deepEqual(visibleCampaigns, ['BRANCH-PROMO', 'GLOBAL-ADMIN']);
});

test('voucher quote and checkout use server discount and persist campaign snapshot with usage limit', () => {
    const { context, cashierToken, adminToken, spreadsheet } = createHarness();
    const created = saveTestPromotion(context, adminToken, { usageLimit: 1 });
    assert.equal(created.success, true);
    assert.throws(() => saveTestPromotion(context, adminToken, {
        code: 'USD-PROMO',
        type: 'FIXED',
        value: 5,
        currencyCode: 'USD'
    }), /PROMOTION_CURRENCY_MISMATCH/);

    const payload = checkoutPayload({
        voucherCode: 'TEST-PROMO',
        payment: { method: 'CASH', amountReceived: 2160 }
    });
    const quote = context.quoteRetailPosSale(payload, cashierToken);
    assert.equal(quote.success, true);
    assert.equal(quote.data.billDiscount, 240);
    assert.equal(quote.data.total, 2160);
    assert.equal(quote.data.promotion.discountAmount, 240);
    assert.equal(spreadsheet.getSheetByName('RetailPOSSales').getLastRow(), 1);

    const stacked = context.quoteRetailPosSale({
        ...payload,
        items: [{ sku: 'SKU-1', quantity: 2, discountAmount: 100 }]
    }, cashierToken);
    assert.equal(stacked.success, false);
    assert.equal(stacked.code, 'PROMOTION_STACKING_FORBIDDEN');

    const sale = context.submitRetailPosSale(payload, cashierToken);
    assert.equal(sale.success, true);
    assert.equal(sale.data.total, 2160);
    assert.equal(sale.data.promotion.code, 'TEST-PROMO');
    const saleRow = spreadsheet.getSheetByName('RetailPOSSales').values[1];
    assert.equal(saleRow[21], created.data.campaignId);
    assert.equal(saleRow[22], 'TEST-PROMO');
    assert.equal(saleRow[24], 'VND');
    assert.equal(saleRow[25], 240);
    const transactions = context.getRetailPosTransactions(cashierToken);
    assert.equal(transactions.success, true);
    assert.equal(transactions.data[0].promotion.campaignId, created.data.campaignId);
    assert.equal(transactions.data[0].promotion.code, 'TEST-PROMO');
    assert.equal(transactions.data[0].promotion.discountAmount, 240);

    const exhausted = context.quoteRetailPosSale(payload, cashierToken);
    assert.equal(exhausted.success, false);
    assert.equal(exhausted.code, 'PROMOTION_LIMIT_REACHED');
});

test('campaign discount allocation never creates negative line discounts on rounding ties', () => {
    const { context, cashierToken, adminToken } = createHarness();
    saveTestPromotion(context, adminToken, {
        code: 'ROUNDING-2',
        type: 'FIXED',
        value: 2,
        currencyCode: 'VND'
    });

    const quote = context.quoteRetailPosSale(checkoutPayload({
        items: Array.from({ length: 4 }, () => ({ sku: 'SKU-1', quantity: 1 })),
        voucherCode: 'ROUNDING-2'
    }), cashierToken);
    assert.equal(quote.success, true);
    assert.equal(quote.data.billDiscount, 2);
    const allocatedDiscounts = quote.data.lines.map(line => line.discount);
    assert.equal(allocatedDiscounts.reduce((sum, amount) => sum + amount, 0), 2);
    assert.ok(allocatedDiscounts.every(amount => amount >= 0));
});

test('checkout extracts included VAT and cash change from server-side price', () => {
    const { context, cashierToken, spreadsheet } = createHarness();
    const result = context.submitRetailPosSale(checkoutPayload(), cashierToken);
    assert.equal(result.success, true);
    assert.equal(result.data.subtotal, 2400);
    assert.equal(result.data.tax, 218);
    assert.equal(result.data.total, 2400);
    assert.equal(result.data.change, 300);
    assert.equal(result.data.lines[0].total, 2400);
    assert.equal(result.data.lines[0].vat, 218);

    const sale = spreadsheet.getSheetByName('RetailPOSSales').values[1];
    assert.equal(sale[9], 'COMPLETED');
    assert.equal(sale[10], 2400);
    assert.equal(sale[12], 218);
    const saleLine = spreadsheet.getSheetByName('RetailPOSSaleLines').values[1];
    assert.equal(saleLine[12] + saleLine[13], saleLine[14]);
    assert.equal(saleLine[13], 218);
    const saleIssue = spreadsheet.getSheetByName('WarehouseLog').values.find(row =>
        row[1] === 'EXPORT' && row[8] === sale[1]);
    assert.equal(saleIssue[2], 'SKU-1');
    assert.equal(saleIssue[5], 2);
});

test('checkout extracts VAT after applying a gross line discount', () => {
    const { context, adminToken } = createHarness();
    const result = context.submitRetailPosSale(checkoutPayload({
        items: [{ sku: 'SKU-1', quantity: 2, discountAmount: 100 }]
    }), adminToken);

    assert.equal(result.success, true);
    assert.equal(result.data.subtotal, 2400);
    assert.equal(result.data.discount, 100);
    assert.equal(result.data.tax, 209);
    assert.equal(result.data.total, 2300);
    assert.equal(result.data.lines[0].total, 2300);
    assert.equal(result.data.lines[0].vat, 209);
});

test('checkout stores an e-invoice request as pending without treating it as issued', () => {
    const { context, cashierToken, spreadsheet } = createHarness();
    const result = context.submitRetailPosSale(checkoutPayload({
        vatRequest: {
            buyerType: 'INDIVIDUAL',
            buyerName: 'Test buyer',
            idCard: '012345678901',
            email: 'buyer@example.com'
        }
    }), cashierToken);

    assert.equal(result.success, true);
    assert.equal(result.data.vatRequestStatus, 'PENDING_PROVIDER');
    const sale = spreadsheet.getSheetByName('RetailPOSSales').values[1];
    assert.equal(sale[19], 'PENDING_PROVIDER');
    assert.deepEqual(JSON.parse(sale[18]), {
        buyerType: 'INDIVIDUAL',
        email: 'buyer@example.com',
        taxCode: '',
        idCard: '012345678901',
        buyerName: 'Test buyer',
        companyName: '',
        address: '',
        phone: '',
        note: ''
    });
});

test('business invoice requests do not retain an individual identity number', () => {
    const { context } = createHarness();
    const normalized = context.retailPosNormalizeVatRequest_({
        buyerType: 'BUSINESS',
        taxCode: '0101234567',
        companyName: 'Test company',
        address: 'Test address',
        idCard: 'SENSITIVE-ID-TEST'
    });

    assert.equal(normalized.idCard, '');
});

test('server quote returns authoritative amounts without posting a sale', () => {
    const { context, cashierToken, spreadsheet } = createHarness();
    const beforeSales = spreadsheet.getSheetByName('RetailPOSSales').getLastRow();
    const beforeWarehouse = spreadsheet.getSheetByName('WarehouseLog').getLastRow();
    const quote = context.quoteRetailPosSale(checkoutPayload(), cashierToken);
    assert.equal(quote.success, true);
    assert.equal(quote.data.total, 2400);
    assert.equal(quote.data.tax, 218);
    assert.equal(spreadsheet.getSheetByName('RetailPOSSales').getLastRow(), beforeSales);
    assert.equal(spreadsheet.getSheetByName('WarehouseLog').getLastRow(), beforeWarehouse);
});

test('cash shortfall returns the authoritative amount and does not create a sale', () => {
    const { context, cashierToken, spreadsheet } = createHarness();
    const payload = checkoutPayload({ payment: { method: 'CASH', amountReceived: 2300 } });
    const result = context.submitRetailPosSale(payload, cashierToken);
    assert.equal(result.success, false);
    assert.equal(result.code, 'PAYMENT_AMOUNT');
    assert.equal(result.data.requiredAmount, 2400);
    assert.equal(spreadsheet.getSheetByName('RetailPOSSales').getLastRow(), 1);
});

test('checkout rejects missing sessions, unauthorized branches, and absent effective tax', () => {
    const { context, cashierToken } = createHarness();
    const missingSession = context.submitRetailPosSale(checkoutPayload(), 'invalid');
    assert.equal(missingSession.success, false);
    assert.equal(missingSession.code, 'UNAUTHENTICATED');

    const wrongBranch = context.submitRetailPosSale(checkoutPayload({ branch: 'RGSHN' }), cashierToken);
    assert.equal(wrongBranch.success, false);
    assert.equal(wrongBranch.code, 'BRANCH_FORBIDDEN');

    const { context: noTaxContext, cashierToken: token, spreadsheet } = createHarness();
    spreadsheet.getSheetByName('RetailPOSTaxRates').values.splice(1, 1);
    const noTax = noTaxContext.submitRetailPosSale(checkoutPayload(), token);
    assert.equal(noTax.success, false);
    assert.equal(noTax.code, 'TAX_RATE_MISSING');
});

test('checkout rejects insufficient stock and unauthorized discounts', () => {
    const { context, cashierToken, spreadsheet } = createHarness();
    const inventory = spreadsheet.getSheetByName('WarehouseLog');
    inventory.values[1][5] = 1;
    const insufficient = context.submitRetailPosSale(checkoutPayload(), cashierToken);
    assert.equal(insufficient.success, false);
    assert.equal(insufficient.code, 'INSUFFICIENT_STOCK');

    const discount = context.submitRetailPosSale(checkoutPayload({
        items: [{ sku: 'SKU-1', quantity: 1, discountAmount: 100 }]
    }), cashierToken);
    assert.equal(discount.success, false);
    assert.equal(discount.code, 'FORBIDDEN_DISCOUNT');
});

test('idempotent retries return the original sale and changed payload conflicts', () => {
    const { context, cashierToken, spreadsheet } = createHarness();
    const payload = checkoutPayload();
    const first = context.submitRetailPosSale(payload, cashierToken);
    const rowCount = spreadsheet.getSheetByName('WarehouseLog').getLastRow();
    const replay = context.submitRetailPosSale(payload, cashierToken);
    assert.equal(replay.success, true);
    assert.equal(replay.data.replayed, true);
    assert.equal(replay.data.saleId, first.data.saleId);
    assert.equal(spreadsheet.getSheetByName('WarehouseLog').getLastRow(), rowCount);

    const conflict = context.submitRetailPosSale({
        ...payload,
        items: [{ sku: 'SKU-1', quantity: 1 }]
    }, cashierToken);
    assert.equal(conflict.success, false);
    assert.equal(conflict.code, 'IDEMPOTENCY_CONFLICT');
});

test('tax rules cannot overlap and use an exclusive end date', () => {
    const { context, adminToken, cashierToken, spreadsheet } = createHarness();
    const overlap = context.saveRetailPosTaxRate({
        sku: 'SKU-1',
        ratePercent: 8,
        effectiveFrom: '2026-01-01',
        effectiveToExclusive: '2027-01-01',
        taxCategory: 'STANDARD',
        legalBasis: 'Configured basis'
    }, adminToken);
    assert.equal(overlap.success, false);
    assert.equal(overlap.code, 'TAX_OVERLAP');

    spreadsheet.getSheetByName('RetailPOSTaxRates').values[1][5] = '2026-10-22';
    const nextRule = context.saveRetailPosTaxRate({
        sku: 'SKU-1',
        ratePercent: 8,
        effectiveFrom: '2026-10-22',
        taxCategory: 'STANDARD',
        legalBasis: 'Next effective period'
    }, adminToken);
    assert.equal(nextRule.success, true);
    const result = context.submitRetailPosSale(checkoutPayload(), cashierToken);
    assert.equal(result.success, true);
    assert.equal(result.data.tax, 178);
});

test('partial writes remain visible as reconciliation-required and cannot be replayed', () => {
    const { context, cashierToken, spreadsheet } = createHarness();
    const payload = checkoutPayload();
    spreadsheet.getSheetByName('WarehouseLog').failNextWrite = true;
    const failed = context.submitRetailPosSale(payload, cashierToken);
    assert.equal(failed.success, false);
    assert.equal(failed.code, 'RECONCILIATION_REQUIRED');
    const replay = context.submitRetailPosSale(payload, cashierToken);
    assert.equal(replay.success, false);
    assert.equal(replay.code, 'RECONCILIATION_REQUIRED');
    assert.equal(spreadsheet.getSheetByName('RetailPOSSales').values[1][9], 'RECONCILIATION_REQUIRED');
});

test('POS returns quote from sale snapshots, require manager completion, and post restock once', () => {
    const { context, cashierToken, managerToken, spreadsheet } = createHarness();
    const sale = context.submitRetailPosSale(checkoutPayload(), cashierToken);
    assert.equal(sale.success, true);

    const lookup = context.getRetailPosReturnableSale(cashierToken, sale.data.saleId);
    assert.equal(lookup.success, true);
    assert.equal(lookup.data.currencyCode, 'VND');
    assert.equal(lookup.data.items[0].unit, 'EA');
    assert.equal(lookup.data.items[0].remainingQuantity, 2);

    const quote = context.quoteRetailPosReturn({
        saleId: sale.data.saleId,
        items: [{ saleLineId: '1', quantity: 1, restockable: true }]
    }, cashierToken);
    assert.equal(quote.success, true);
    assert.equal(quote.data.refundTotal, 1200);
    assert.equal(quote.data.currencyCode, 'VND');

    const request = {
        saleId: sale.data.saleId,
        idempotencyKey: 'return-test-key-001',
        reason: 'DEFECTIVE',
        items: [{ saleLineId: '1', quantity: 1, restockable: true }]
    };
    const submitted = context.submitRetailPosReturn(request, cashierToken);
    assert.equal(submitted.success, true);
    assert.equal(submitted.data.status, 'PENDING_APPROVAL');
    const replay = context.submitRetailPosReturn(request, cashierToken);
    assert.equal(replay.success, true);
    assert.equal(replay.data.replayed, true);
    assert.equal(replay.data.returnId, submitted.data.returnId);

    const queue = context.getRetailPosPendingReturns(managerToken);
    assert.equal(queue.success, true);
    assert.equal(queue.data.length, 1);
    assert.equal(queue.data[0].lines[0].unit, 'EA');

    const completed = context.completeRetailPosReturn({
        returnId: submitted.data.returnId,
        refundMethod: 'CASH',
        refundReference: '',
        restockableLineIds: ['1']
    }, managerToken);
    assert.equal(completed.success, true);
    assert.equal(completed.data.status, 'COMPLETED');
    const warehouse = spreadsheet.getSheetByName('WarehouseLog');
    const returnMoves = warehouse.values.filter(row => row[1] === 'RETURN');
    assert.equal(returnMoves.length, 1);
    assert.equal(returnMoves[0][4], 'EA');
    assert.equal(returnMoves[0][5], 1);
    const completionAudit = spreadsheet.getSheetByName('ErpAuditLog').values.find(row => row[5] === 'POS_RETURN_COMPLETED');
    assert.match(completionAudit[8], /items=1:1/);
    assert.match(completionAudit[8], /method=CASH/);

    const completionReplay = context.completeRetailPosReturn({
        returnId: submitted.data.returnId,
        refundMethod: 'CASH',
        refundReference: '',
        restockableLineIds: ['1']
    }, managerToken);
    assert.equal(completionReplay.success, true);
    assert.equal(completionReplay.data.replayed, true);
    assert.equal(warehouse.values.filter(row => row[1] === 'RETURN').length, 1);

    const remaining = context.getRetailPosReturnableSale(cashierToken, sale.data.saleId);
    assert.equal(remaining.success, true);
    assert.equal(remaining.data.items[0].remainingQuantity, 1);
});

test('POS return idempotency conflicts and pending returns block duplicate quantities', () => {
    const { context, cashierToken, managerToken } = createHarness();
    const sale = context.submitRetailPosSale(checkoutPayload(), cashierToken);
    const request = {
        saleId: sale.data.saleId,
        idempotencyKey: 'return-test-key-002',
        reason: 'DEFECTIVE',
        items: [{ saleLineId: '1', quantity: 1, restockable: false }]
    };
    assert.equal(context.submitRetailPosReturn(request, cashierToken).success, true);

    const conflict = context.submitRetailPosReturn({
        ...request,
        items: [{ saleLineId: '1', quantity: 2, restockable: false }]
    }, cashierToken);
    assert.equal(conflict.success, false);
    assert.equal(conflict.code, 'IDEMPOTENCY_CONFLICT');

    const pending = context.quoteRetailPosReturn({
        saleId: sale.data.saleId,
        items: [{ saleLineId: '1', quantity: 1, restockable: false }]
    }, cashierToken);
    assert.equal(pending.success, false);
    assert.equal(pending.code, 'RETURN_PENDING_EXISTS');

    const cashierQueue = context.getRetailPosPendingReturns(cashierToken);
    assert.equal(cashierQueue.success, false);
    assert.equal(cashierQueue.code, 'FORBIDDEN');
    const managerQueue = context.getRetailPosPendingReturns(managerToken);
    assert.equal(managerQueue.success, true);
    const rejected = context.rejectRetailPosReturn({
        returnId: managerQueue.data[0].returnId,
        rejectionReason: 'Return not eligible'
    }, managerToken);
    assert.equal(rejected.success, true);
    const rejectionAudit = context.SpreadsheetApp.getActiveSpreadsheet()
        .getSheetByName('ErpAuditLog').values.find(row => row[5] === 'POS_RETURN_REJECTED');
    assert.match(rejectionAudit[8], /items=1:1/);

    const afterRejection = context.quoteRetailPosReturn({
        saleId: sale.data.saleId,
        items: [{ saleLineId: '1', quantity: 2, restockable: false }]
    }, cashierToken);
    assert.equal(afterRejection.success, true);
});

test('unauthorized return rejection leaves a pending request unchanged', () => {
    const { context, cashierToken, spreadsheet } = createHarness();
    const sale = context.submitRetailPosSale(checkoutPayload(), cashierToken);
    const submitted = context.submitRetailPosReturn({
        saleId: sale.data.saleId,
        idempotencyKey: 'return-test-key-003',
        reason: 'DEFECTIVE',
        items: [{ saleLineId: '1', quantity: 1, restockable: false }]
    }, cashierToken);
    spreadsheet.addUser('other-manager', 'manager', 'RGSHN', 'RGSHN');
    const otherManagerToken = context.createPurchaseSession_('other-manager', 'WEB-aaaaaaaaaaaaaaaa');

    const lookupDenied = context.getRetailPosReturnableSale(otherManagerToken, sale.data.saleId);
    assert.equal(lookupDenied.success, false);
    assert.equal(lookupDenied.code, 'BRANCH_FORBIDDEN');

    const denied = context.rejectRetailPosReturn({
        returnId: submitted.data.returnId,
        rejectionReason: 'Not authorized'
    }, otherManagerToken);
    assert.equal(denied.success, false);
    assert.equal(denied.code, 'BRANCH_FORBIDDEN');
    assert.equal(spreadsheet.getSheetByName('RetailPOSReturns').values[1][9], 'PENDING_APPROVAL');
});

test('return completion write failures require reconciliation and block replay', () => {
    const { context, cashierToken, managerToken, spreadsheet } = createHarness();
    const sale = context.submitRetailPosSale(checkoutPayload(), cashierToken);
    const submitted = context.submitRetailPosReturn({
        saleId: sale.data.saleId,
        idempotencyKey: 'return-test-key-004',
        reason: 'DEFECTIVE',
        items: [{ saleLineId: '1', quantity: 1, restockable: true }]
    }, cashierToken);
    spreadsheet.getSheetByName('WarehouseLog').failNextWrite = true;

    const failed = context.completeRetailPosReturn({
        returnId: submitted.data.returnId,
        refundMethod: 'CASH',
        refundReference: '',
        restockableLineIds: ['1']
    }, managerToken);
    assert.equal(failed.success, false);
    assert.equal(failed.code, 'RECONCILIATION_REQUIRED');
    assert.equal(spreadsheet.getSheetByName('RetailPOSReturns').values[1][9], 'RECONCILIATION_REQUIRED');

    const retry = context.completeRetailPosReturn({
        returnId: submitted.data.returnId,
        refundMethod: 'CASH',
        refundReference: '',
        restockableLineIds: ['1']
    }, managerToken);
    assert.equal(retry.success, false);
    assert.equal(retry.code, 'RETURN_STATUS_CONFLICT');
});

test('return submissions with partial writes require reconciliation and cannot replay as success', () => {
    const { context, cashierToken, spreadsheet } = createHarness();
    const sale = context.submitRetailPosSale(checkoutPayload(), cashierToken);
    const request = {
        saleId: sale.data.saleId,
        idempotencyKey: 'return-test-key-005',
        reason: 'DEFECTIVE',
        items: [{ saleLineId: '1', quantity: 1, restockable: true }]
    };
    spreadsheet.getSheetByName('RetailPOSReturnLines').failNextWrite = true;

    const failed = context.submitRetailPosReturn(request, cashierToken);
    assert.equal(failed.success, false);
    assert.equal(failed.code, 'RETURN_SUBMIT_FAILED');
    assert.equal(spreadsheet.getSheetByName('RetailPOSReturns').values[1][9], 'RECONCILIATION_REQUIRED');
    assert.equal(
        spreadsheet.getSheetByName('ErpAuditLog').values.some(row => row[5] === 'POS_RETURN_RECONCILIATION_REQUIRED'),
        true
    );

    const replay = context.submitRetailPosReturn(request, cashierToken);
    assert.equal(replay.success, false);
    assert.equal(replay.code, 'RECONCILIATION_REQUIRED');
});

test('legacy POS sales without currency snapshots cannot be returned', () => {
    const { context, cashierToken, spreadsheet } = createHarness();
    const sale = context.submitRetailPosSale(checkoutPayload(), cashierToken);
    const sales = spreadsheet.getSheetByName('RetailPOSSales');
    const currencyIndex = sales.values[0].indexOf('CurrencyCode');
    sales.values[1][currencyIndex] = '';

    const lookup = context.getRetailPosReturnableSale(cashierToken, sale.data.saleId);
    assert.equal(lookup.success, false);
    assert.equal(lookup.code, 'RETURN_CURRENCY_MISSING');
});

test('POS quotes and sales bind customer identity to an active tenant PartnerCode', () => {
    const { context, cashierToken, spreadsheet } = createHarness();
    const partners = spreadsheet.insertSheet('Partners');
    partners.appendRow(['PartnerCode', 'PartnerName', 'PartnerType', 'Status']);
    partners.appendRow(['CUST-001', 'Verified Customer', 'KHACH_HANG', 'ACTIVE']);

    const payload = checkoutPayload({
        customerCode: 'cust-001',
        customerName: 'Untrusted browser name',
        payment: { method: 'CASH', amountReceived: 2700 }
    });
    const quote = context.quoteRetailPosSale(payload, cashierToken);
    assert.equal(quote.success, true);
    assert.equal(quote.data.customerCode, 'CUST-001');
    assert.equal(quote.data.customerName, 'Verified Customer');

    const sale = context.submitRetailPosSale(payload, cashierToken);
    assert.equal(sale.success, true);
    assert.equal(sale.data.customerCode, 'CUST-001');
    assert.equal(sale.data.customerName, 'Verified Customer');
    const transactions = context.getRetailPosTransactions(cashierToken);
    assert.equal(transactions.success, true);
    assert.equal(transactions.data[0].customerCode, 'CUST-001');

    const sales = spreadsheet.getSheetByName('RetailPOSSales');
    const customerCodeColumn = sales.values[0].indexOf('CustomerCode');
    assert.equal(sales.values[1][customerCodeColumn], 'CUST-001');
    assert.equal(sales.values[1][8], 'Verified Customer');

    const replay = context.submitRetailPosSale(payload, cashierToken);
    assert.equal(replay.success, true);
    assert.equal(replay.data.customerCode, 'CUST-001');
    assert.equal(replay.data.replayed, true);

    partners.appendRow(['CUST-001', 'Duplicate Customer', 'NHA_CUNG_CAP', 'ACTIVE']);
    const duplicateCustomer = context.quoteRetailPosSale(payload, cashierToken);
    assert.equal(duplicateCustomer.success, false);
    assert.equal(duplicateCustomer.code, 'DUPLICATE_CUSTOMER_CODE');

    const unknownCustomer = context.quoteRetailPosSale(
        checkoutPayload({ customerCode: 'UNKNOWN' }),
        cashierToken
    );
    assert.equal(unknownCustomer.success, false);
    assert.equal(unknownCustomer.code, 'CUSTOMER_NOT_FOUND');
});
