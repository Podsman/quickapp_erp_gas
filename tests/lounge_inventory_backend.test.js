const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function createInventoryBackend(initialRows, actor) {
    const rows = initialRows.map(row => row.slice());
    const sheet = {
        getLastRow() {
            return rows.length;
        },
        getLastColumn() {
            return 12;
        },
        getRange(row, column, rowCount, columnCount) {
            const read = display => Array.from({ length: rowCount }, (_, rowOffset) =>
                Array.from({ length: columnCount }, (_, columnOffset) => {
                    const value = (rows[row + rowOffset - 1] || [])[column + columnOffset - 1];
                    if (value === undefined || value === null) return '';
                    return display ? String(value) : value;
                })
            );
            return {
                getValues: () => read(false),
                getDisplayValues: () => read(true),
                setNumberFormat() {},
                setValues(values) {
                    values.forEach((valueRow, rowOffset) => {
                        const targetRow = row + rowOffset - 1;
                        if (!rows[targetRow]) rows[targetRow] = Array(12).fill('');
                        valueRow.forEach((value, columnOffset) => {
                            rows[targetRow][column + columnOffset - 1] = value;
                        });
                    });
                }
            };
        },
        deleteRow(row) {
            rows.splice(row - 1, 1);
        }
    };
    const context = {
        Logger: { log() {} },
        Session: { getScriptTimeZone: () => 'GMT+7' },
        Utilities: {
            formatDate(date, _zone, pattern) {
                const year = date.getFullYear();
                const month = String(date.getMonth() + 1).padStart(2, '0');
                const day = String(date.getDate()).padStart(2, '0');
                if (pattern === 'yyyyMMdd') return `${year}${month}${day}`;
                if (pattern === 'dd/MM/yyyy') return `${day}/${month}/${year}`;
                if (pattern === 'HH:mm') return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
                return `${year}-${month}-${day}`;
            }
        },
        SpreadsheetApp: { flush() {} },
        LockService: {
            getScriptLock: () => ({ waitLock() {}, releaseLock() {} })
        }
    };
    vm.createContext(context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'code.gs'), 'utf8'), context);
    context.getPurchaseSpreadsheet_ = () => ({
        getSheetByName: name => name === 'FoodSafetyLog' ? sheet : null
    });
    context.purchaseRequireActor_ = () => actor;
    context.warehouseConfiguredBranches_ = () => [
        { code: 'RGSTBP', name: 'Store A', warehouse: 'WH-A', site: 'SITE-A' },
        { code: 'RGSHN', name: 'Store B', warehouse: 'WH-B', site: 'SITE-B' }
    ];
    context.purchaseBranchAllowed_ = (currentActor, store) =>
        currentActor.isGlobal || currentActor.allowedStores.includes(String(store).toUpperCase());
    context.warehouseResolveAuthorizedBranch_ = (currentActor, store) => {
        const code = String(store || '').toUpperCase();
        if (!context.purchaseBranchAllowed_(currentActor, code)) throw new Error('FORBIDDEN: no store access');
        return { code };
    };
    return { backend: context, rows };
}

function inventoryRow(date, code, store, quantity = 1) {
    return [date, '08:30', code, `Name ${code}`, 'kg', quantity, 'Cat 2', 'Cat 3', 'Brand', 'Origin', 'Cat 5', store];
}

test('FoodSafetyLog inventory is date/store filtered and paginated within authorized warehouses', () => {
    const rows = [['Date', 'Time', 'Code', 'Name', 'Unit', 'Qty', 'Cat2', 'Cat3', 'Brand', 'Origin', 'Cat5', 'Store']];
    for (let index = 0; index < 12; index++) rows.push(inventoryRow('2026-11-04', `SKU-${index}`, 'RGSTBP', index));
    rows.push(inventoryRow('2026-11-03', 'OLD', 'RGSTBP'));
    rows.push(inventoryRow('2026-11-04', 'OTHER', 'RGSHN'));
    const { backend } = createInventoryBackend(rows, {
        store: 'RGSTBP',
        allowedStores: ['RGSTBP'],
        isGlobal: false
    });

    const first = backend.getLoungeFoodSafetyInventoryPage('token', {
        startDate: '2026-11-04',
        endDate: '2026-11-04',
        page: 1,
        pageSize: 10
    });
    assert.equal(first.success, true);
    assert.equal(first.total, 12);
    assert.equal(first.rows.length, 10);
    assert.equal(first.store, 'RGSTBP');
    assert.equal(first.rows[0].quantity, 0);
    assert.equal(first.totalPages, 2);

    const second = backend.getLoungeFoodSafetyInventoryPage('token', {
        startDate: '2026-11-04',
        endDate: '2026-11-04',
        page: 2,
        pageSize: 10
    });
    assert.deepEqual(Array.from(second.rows, row => row.code), ['SKU-10', 'SKU-11']);
    assert.equal(backend.getLoungeFoodSafetyInventoryPage('token', {
        startDate: '2026-11-04',
        endDate: '2026-11-04',
        store: 'RGSHN'
    }).success, false);
    assert.equal(backend.getLoungeFoodSafetyInventoryPage('token', {
        startDate: '2026-11-05',
        endDate: '2026-11-04'
    }).success, false);
    assert.equal(backend.getLoungeFoodSafetyInventoryPage('token', {
        startDate: '2026-11-04',
        endDate: '2026-11-04',
        pageSize: 101
    }).success, false);
});

test('FoodSafetyLog inventory edits validate row version and warehouse authorization before writes', () => {
    const initial = [
        ['Date', 'Time', 'Code', 'Name', 'Unit', 'Qty', 'Cat2', 'Cat3', 'Brand', 'Origin', 'Cat5', 'Store'],
        inventoryRow('2026-11-04', 'SKU-1', 'RGSTBP', 4),
        inventoryRow('2026-11-04', 'SECRET', 'RGSHN', 9)
    ];
    const { backend, rows } = createInventoryBackend(initial, {
        store: 'RGSTBP',
        allowedStores: ['RGSTBP'],
        isGlobal: false
    });
    const listed = backend.getLoungeFoodSafetyInventoryPage('token', {
        startDate: '2026-11-04',
        endDate: '2026-11-04',
        pageSize: 25
    });
    assert.equal(listed.total, 1);
    const row = listed.rows[0];
    const update = backend.updateLoungeFoodSafetyInventoryRow('token', row.rowNumber, row.version, {
        date: '2026-11-04',
        time: '09:15',
        code: 'SKU-1-EDIT',
        name: 'Updated name',
        unit: 'g',
        quantity: '6.5',
        cat2: 'New category',
        cat3: 'Cat 3',
        brand: 'Brand',
        origin: 'Origin',
        cat5: 'Cat 5',
        store: 'RGSTBP'
    });
    assert.equal(update.success, true);
    assert.deepEqual(rows[1].slice(1, 4), ['09:15', 'SKU-1-EDIT', 'Updated name']);
    assert.equal(rows[1][5], 6.5);

    const stale = backend.deleteLoungeFoodSafetyInventoryRow('token', row.rowNumber, row.version);
    assert.equal(stale.success, false);
    assert.match(stale.message, /CONFLICT/);

    const latest = backend.getLoungeFoodSafetyInventoryPage('token', {
        startDate: '2026-11-04',
        endDate: '2026-11-04',
        pageSize: 25
    }).rows[0];
    const unauthorized = backend.updateLoungeFoodSafetyInventoryRow('token', latest.rowNumber, latest.version, {
        date: '2026-11-04', time: '09:15', code: 'SKU-1-EDIT', name: 'Updated name',
        unit: 'g', quantity: '6.5', store: 'RGSHN'
    });
    assert.equal(unauthorized.success, false);
    assert.match(unauthorized.message, /FORBIDDEN/);
    const unauthorizedDelete = backend.deleteLoungeFoodSafetyInventoryRow(
        'token',
        3,
        JSON.stringify(['2026-11-04', '08:30', 'SECRET', 'Name SECRET', 'kg', '9', 'Cat 2', 'Cat 3', 'Brand', 'Origin', 'Cat 5', 'RGSHN'])
    );
    assert.equal(unauthorizedDelete.success, false);
    assert.match(unauthorizedDelete.message, /FORBIDDEN/);

    const deleted = backend.deleteLoungeFoodSafetyInventoryRow('token', latest.rowNumber, latest.version);
    assert.equal(deleted.success, true);
    assert.equal(rows.length, 2);
});

test('FoodSafetyLog inventory supports global ALL store flag and keyword search filtering', () => {
    const rows = [
        ['Date', 'Time', 'Code', 'Name', 'Unit', 'Qty', 'Cat2', 'Cat3', 'Brand', 'Origin', 'Cat5', 'Store'],
        inventoryRow('2026-10-19', 'F169266', 'RGSTBP', 1),
        inventoryRow('2026-10-19', 'F159290', 'RGSHN', 254)
    ];
    rows[1][3] = 'Bánh Donut đường (Pc)';
    rows[1][8] = 'Annam Gourmet';
    rows[2][3] = 'Tôm Sú Tự Nhiên Cà Mau';
    rows[2][8] = 'HDC';

    const { backend } = createInventoryBackend(rows, {
        store: 'ALL',
        allowedStores: ['ALL'],
        isGlobal: true
    });

    const allStores = backend.getLoungeFoodSafetyInventoryPage('token', {
        startDate: '2026-10-01',
        endDate: '2026-10-31',
        store: 'ALL',
        pageSize: 25
    });
    assert.equal(allStores.success, true);
    assert.equal(allStores.canViewAll, true);
    assert.equal(allStores.total, 2);

    const singleStore = backend.getLoungeFoodSafetyInventoryPage('token', {
        startDate: '2026-10-01',
        endDate: '2026-10-31',
        store: 'RGSHN',
        pageSize: 25
    });
    assert.equal(singleStore.success, true);
    assert.equal(singleStore.canViewAll, true);
    assert.equal(singleStore.total, 1);
    assert.equal(singleStore.rows[0].code, 'F159290');

    const bySearch = backend.getLoungeFoodSafetyInventoryPage('token', {
        startDate: '2026-10-01',
        endDate: '2026-10-31',
        store: 'ALL',
        search: 'donut',
        pageSize: 25
    });
    assert.equal(bySearch.success, true);
    assert.equal(bySearch.total, 1);
    assert.equal(bySearch.rows[0].code, 'F169266');
});
