const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const backendPath = path.join(__dirname, '..', 'released_products_backend.gs');
const modalPath = path.join(__dirname, '..', 'modal_released_products.html');

function createSheet(rows) {
    const data = rows.map(row => row.slice());
    function ensureSize(rowCount, columnCount) {
        while (data.length < rowCount) data.push([]);
        data.forEach(row => {
            while (row.length < columnCount) row.push('');
        });
    }

    return {
        getLastRow() {
            for (let index = data.length - 1; index >= 0; index--) {
                if (data[index].some(value => value !== '' && value !== null && value !== undefined)) return index + 1;
            }
            return 0;
        },
        getLastColumn() {
            return data.reduce((max, row) => Math.max(max, row.length), 0);
        },
        getDataRange() {
            return this.getRange(1, 1, this.getLastRow(), this.getLastColumn());
        },
        getRange(row, column, rowCount, columnCount) {
            return {
                getValues() {
                    return Array.from({ length: rowCount }, (_, rowOffset) =>
                        Array.from({ length: columnCount }, (_, columnOffset) =>
                            data[row - 1 + rowOffset]?.[column - 1 + columnOffset] ?? ''
                        )
                    );
                },
                setValues(values) {
                    ensureSize(row - 1 + values.length, column - 1 + columnCount);
                    values.forEach((valueRow, rowOffset) => {
                        valueRow.forEach((value, columnOffset) => {
                            data[row - 1 + rowOffset][column - 1 + columnOffset] = value;
                        });
                    });
                },
                clearContent() {
                    for (let rowOffset = 0; rowOffset < rowCount; rowOffset++) {
                        for (let columnOffset = 0; columnOffset < columnCount; columnOffset++) {
                            if (data[row - 1 + rowOffset]) data[row - 1 + rowOffset][column - 1 + columnOffset] = '';
                        }
                    }
                }
            };
        },
        setFrozenRows() {},
        _data: data
    };
}

function createBackendContext(sourceRows, categoryRows, mappingRows, configRows) {
    const source = createSheet(sourceRows);
    const categories = categoryRows ? createSheet(categoryRows) : null;
    const mapping = mappingRows ? createSheet(mappingRows) : null;
    const config = configRows ? createSheet(configRows) : null;
    const sheets = new Map([['Query result', source]]);
    if (categories) sheets.set('ReleasedProducts_Categories', categories);
    if (mapping) sheets.set('Config_ColumnMapping', mapping);
    if (config) sheets.set('ReleasedProducts_Config', config);
    const spreadsheet = {
        getSheetByName(name) {
            return sheets.get(name) || null;
        },
        insertSheet(name) {
            const sheet = createSheet([]);
            sheets.set(name, sheet);
            return sheet;
        }
    };
    const context = {
        console,
        getMasterSpreadsheet: () => spreadsheet
    };
    vm.createContext(context);
    vm.runInContext(fs.readFileSync(backendPath, 'utf8'), context);
    return { context, sheets };
}

function sourceRows() {
    const headers = ['Category Name'];
    for (let level = 1; level <= 8; level++) headers.push(`Category Name Level ${level}`);
    headers.push('Purchase Unit');
    return [
        headers,
        [
            '1010104 - HOT AND COLD',
            '1 - FOOD',
            '101 - DRY FOOD',
            '10101 - SWEET GROCERY',
            '1010104 - HOT AND COLD',
            '101010401 - TEA',
            '10101040101 - TEA BULK',
            '1010104010101 - BLACK TEA',
            '101010401010101 - BLACK TEA',
            'THUNG'
        ],
        [
            '10102 - SALTY GROCERY',
            '1 - FOOD',
            '101 - DRY FOOD',
            '10102 - SALTY GROCERY',
            '',
            '',
            '',
            '',
            'N/A',
            'KIEN'
        ],
        [
            '1010104 - HOT AND COLD',
            '1 - FOOD',
            '101 - DRY FOOD',
            '10101 - SWEET GROCERY',
            '1010104 - HOT AND COLD',
            '101010401 - TEA',
            '10101040101 - TEA BULK',
            '1010104010101 - BLACK TEA',
            '101010401010101 - BLACK TEA',
            'THUNG'
        ]
    ];
}

test('category sync normalizes Query result levels, removes duplicates and persists parent relationships', () => {
    const { context, sheets } = createBackendContext(sourceRows());
    const result = context.getReleasedProductCategories('token');

    assert.equal(result.success, true);
    assert.equal(result.data.length, 9);
    assert.equal(result.data[0].categoryCode, '1');
    assert.equal(result.data[0].categoryName, 'FOOD');
    assert.equal(result.data[1].parentCategoryId, result.data[0].categoryId);
    assert.equal(result.data.find(item => item.categoryLevel === 8).categoryLevel, 8);

    const stored = sheets.get('ReleasedProducts_Categories')._data;
    assert.equal(stored[0].length, 10);
    assert.equal(stored[1][7], true);
    assert.equal(stored[1][8], '{}');

    const path = result.data.filter(item => item.categoryLevel <= 3).slice(0, 3);
    const validSelection = {
        categoryIds: path.map(item => item.categoryId),
        categoryLevels: path.map(item => item.sourceValue)
    };
    assert.equal(context.releasedProductsValidateCategorySelection_(validSelection, validSelection.categoryLevels), null);

    const invalidSelection = {
        categoryIds: [path[0].categoryId, path[1].categoryId, result.data.find(item => item.categoryLevel === 4).categoryId],
        categoryLevels: [path[0].sourceValue, path[1].sourceValue, result.data.find(item => item.categoryLevel === 4).sourceValue]
    };
    assert.match(
        context.releasedProductsValidateCategorySelection_(invalidSelection, invalidSelection.categoryLevels),
        /Cây danh mục không hợp lệ/
    );
});

test('category synchronization preserves future custom columns and marks removed source rows inactive', () => {
    const headers = [
        'CategoryId', 'CategoryCode', 'CategoryName', 'CategoryLevel', 'ParentCategoryId',
        'ParentCategoryCode', 'SourceValue', 'IsActive', 'AttributesJson', 'SyncedAt', 'CustomNote'
    ];
    const categoryRows = [
        headers,
        ['L1:1', '1', 'FOOD', 1, '', '', '1 - FOOD', true, '{}', '', 'keep this'],
        ['L1:OLD', 'OLD', 'Removed', 1, '', '', 'OLD - Removed', true, '{}', '', 'historical']
    ];
    const { context, sheets } = createBackendContext(sourceRows(), categoryRows);
    const result = context.getReleasedProductCategories('token');
    const rows = sheets.get('ReleasedProducts_Categories')._data;
    const food = rows.find(row => row[0] === 'L1:1');
    const removed = rows.find(row => row[0] === 'L1:OLD');

    assert.equal(result.success, true);
    assert.equal(food[10], 'keep this');
    assert.equal(removed[7], false);
    assert.equal(removed[10], 'historical');
});

test('category sync reports missing level columns rather than returning an empty success', () => {
    const { context } = createBackendContext([['Category Name Level 1'], ['1 - FOOD']]);
    const result = context.getReleasedProductCategories('token');
    assert.equal(result.success, false);
    assert.match(result.message, /category cấp 2/);
});

test('category sync follows saved column mappings when Query result headers differ', () => {
    const headers = Array.from({ length: 8 }, (_, index) => `Business Category ${index + 1}`);
    const row = Array.from({ length: 8 }, (_, index) => `${index + 1} - MAPPED CATEGORY ${index + 1}`);
    headers.push('Purchase Unit');
    row.push('BOX');
    const mappings = [['Key', 'Header Name']];
    for (let level = 1; level <= 8; level++) {
        mappings.push([`cat${level}`, `Business Category ${level}`]);
    }

    const { context } = createBackendContext([headers, row], null, mappings);
    const result = context.getReleasedProductCategories('token');

    assert.equal(result.success, true);
    assert.equal(result.data.length, 8);
    assert.equal(result.data[0].sourceValue, '1 - MAPPED CATEGORY 1');
    assert.equal(result.data[7].sourceValue, '8 - MAPPED CATEGORY 8');
});

test('existing product fields prefer Query result and fill missing supplier/category from saved configuration', () => {
    const configHeaders = [
        'ProductId', 'VendorId', 'VendorName',
        ...Array.from({ length: 8 }, (_, index) => `CategoryLevel${index + 1}`)
    ];
    const configRow = ['SKU-OLD', 'VENDOR-OLD', 'Existing Vendor', 'Saved Category 1', 'Saved Category 2'];
    const { context } = createBackendContext(
        sourceRows(),
        null,
        null,
        [configHeaders, configRow]
    );
    context.getAllDataForCache = () => [{
        i: 'SKU-OLD',
        c1: 'Query Category 1',
        c2: '',
        vid: '',
        vname: ''
    }];

    const result = context.getReleasedProductsMaster('token');
    assert.equal(result.success, true);
    assert.equal(result.data[0].vendorId, 'VENDOR-OLD');
    assert.equal(result.data[0].vendorName, 'Existing Vendor');
    assert.equal(result.data[0].category1, 'Query Category 1');
    assert.equal(result.data[0].category2, 'Saved Category 2');
});

test('purchase units are deduplicated and synchronized into an extensible database table', () => {
    const { context, sheets } = createBackendContext(sourceRows());
    const result = context.getReleasedProductPurchaseUnits('token');

    assert.equal(result.success, true);
    assert.deepEqual(Array.from(result.data, unit => unit.sourceValue), ['THUNG', 'KIEN']);
    const stored = sheets.get('ReleasedProducts_Units')._data;
    assert.equal(stored[0][0], 'UnitCode');
    assert.equal(stored[1][0], 'THUNG');
    assert.equal(stored[1][4], '{}');
    assert.equal(context.releasedProductsValidatePurchaseUnit_('THUNG'), null);
    assert.match(context.releasedProductsValidatePurchaseUnit_('UNLISTED'), /không có trong danh mục/);
});

test('released product form uses labeled selects for all eight category levels', () => {
    const modal = fs.readFileSync(modalPath, 'utf8');
    for (let level = 1; level <= 8; level++) {
        assert.match(modal, new RegExp(`id="rpFormCategory${level}" onchange="handleReleasedProductCategoryChange\\(${level}\\)`));
        assert.match(modal, new RegExp(`for="rpFormCategory${level}"`));
    }
    assert.doesNotMatch(modal, /<input[^>]+id="rpFormCategory[23]"/);
    assert.match(modal, /<select id="rpFormPurchaseUnit"/);
});
