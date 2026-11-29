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
    }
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
    constructor() { this.sheets = new Map(); }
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
        String,
        Number,
        Array,
        Object,
        RegExp,
        isFinite,
        getPurchaseSpreadsheet_() { return activeSpreadsheet; },
        purchaseRequireActor_(token, allowedRoles) {
            const role = token === 'admin-token' ? 'admin' : token === 'manager-token' ? 'manager' :
                token === 'cashier-token' ? 'cashier' : '';
            if (!role) throw new Error('UNAUTHENTICATED: Sign in is required.');
            if (allowedRoles && !allowedRoles.includes(role)) throw new Error('FORBIDDEN: Role is not allowed.');
            return { username: role, role };
        },
        LockService: {
            getScriptLock() { return { waitLock() {}, releaseLock() {} }; }
        }
    };
    vm.createContext(context);
    vm.runInContext(
        fs.readFileSync(path.join(__dirname, '..', 'promotion_loyalty_backend.gs'), 'utf8'),
        context
    );
    return {
        context,
        get spreadsheet() { return activeSpreadsheet; },
        useSpreadsheet(spreadsheet) { activeSpreadsheet = spreadsheet; }
    };
}

function tier(overrides = {}) {
    return {
        id: 'gold',
        name: 'Gold',
        icon: 'fa-crown',
        color: 'amber',
        spendLabel: '1000',
        pointRate: 2,
        pointNote: 'Configured policy',
        billDiscount: 5,
        benefits: 'Priority support',
        status: 'OPEN',
        ...overrides
    };
}

test('loyalty tier rules require authenticated access and persist only in the active tenant workbook', () => {
    const { context, spreadsheet, useSpreadsheet } = createHarness();

    assert.equal(context.promotionLoyaltyGetTiers_('', spreadsheet).code, 'UNAUTHENTICATED');
    assert.equal(context.promotionLoyaltySaveTier_('cashier-token', tier()).code, 'FORBIDDEN');
    assert.equal(context.promotionLoyaltySaveTier_('admin-token', tier({ pointRate: 101 })).code, 'INVALID_LOYALTY_TIER_RATE');

    const saved = context.promotionLoyaltySaveTier_('manager-token', tier());
    assert.equal(saved.success, true);
    assert.equal(saved.tier.id, 'gold');
    assert.deepEqual(
        Array.from(context.promotionLoyaltyGetTiers_('cashier-token', spreadsheet).vipTiers, item => item.name),
        ['Gold']
    );

    const updated = context.promotionLoyaltySaveTier_('admin-token', tier({ name: 'Gold Plus' }));
    assert.equal(updated.success, true);
    assert.equal(spreadsheet.getSheetByName('Promo_VipTiers').getLastRow(), 2);

    const otherTenant = new MockSpreadsheet();
    useSpreadsheet(otherTenant);
    assert.equal(context.promotionLoyaltyGetTiers_('admin-token', otherTenant).vipTiers.length, 0);
    assert.equal(context.promotionLoyaltySaveTier_('admin-token', tier({ id: '../gold' })).success, false);

    useSpreadsheet(spreadsheet);
    assert.equal(context.promotionLoyaltyDeleteTier_('cashier-token', 'gold').code, 'FORBIDDEN');
    assert.equal(context.promotionLoyaltyDeleteTier_('admin-token', 'gold').success, true);
    assert.equal(context.promotionLoyaltyGetTiers_('admin-token', spreadsheet).vipTiers.length, 0);
});
