const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

test('Lounge food safety tables render into modal_lounge tables without collision with modal_warehouse', () => {
    // 1. Read files
    const modalWh = fs.readFileSync(path.join(__dirname, '..', 'modal_warehouse.html'), 'utf8');
    const modalLounge = fs.readFileSync(path.join(__dirname, '..', 'modal_lounge.html'), 'utf8');
    const jsLounge = fs.readFileSync(path.join(__dirname, '..', 'js_module_lounge.html'), 'utf8');

    // 2. Setup mock DOM
    const html = `
        <!DOCTYPE html>
        <html>
        <body>
            ${modalWh}
            ${modalLounge}
        </body>
        </html>
    `;

    // Simple DOM parser simulation or check IDs
    const jsClean = jsLounge
        .replace(/<\/?script[^>]*>/gi, '')
        .replace(/\/\/# sourceURL=.*$/gm, '');

    // Assert modal_warehouse uses whFsStep1TableBody
    assert.match(modalWh, /id="whFsStep1TableBody"/);
    assert.match(modalWh, /id="whFsStep2TableBody"/);
    assert.match(modalWh, /id="whFsStep3TableBody"/);
    assert.doesNotMatch(modalWh, /id="fsStep1TableBody"/);
    assert.doesNotMatch(modalWh, /id="fsStep2TableBody"/);
    assert.doesNotMatch(modalWh, /id="fsStep3TableBody"/);

    // Assert modal_lounge uses fsStep1TableBody
    assert.match(modalLounge, /id="fsStep1TableBody"/);
    assert.match(modalLounge, /id="fsStep2TableBody"/);
    assert.match(modalLounge, /id="fsStep3TableBody"/);

    // Assert js_module_lounge has getLoungeFoodSafetyTbody scoping
    assert.match(jsClean, /getLoungeFoodSafetyTbody/);
    assert.match(jsClean, /getLoungeFoodSafetyTbody\(1\)/);
    assert.match(jsClean, /getLoungeFoodSafetyTbody\(2\)/);
    assert.match(jsClean, /getLoungeFoodSafetyTbody\(3\)/);
});

test('Chef settings are exclusive to the Step 3 screen and focused views hide the quick nav', () => {
    const modalLounge = fs.readFileSync(path.join(__dirname, '..', 'modal_lounge.html'), 'utf8');
    const jsLounge = fs.readFileSync(path.join(__dirname, '..', 'js_module_lounge.html'), 'utf8');

    assert.match(modalLounge, /id="loungeQuickNavGroup"/);
    assert.match(modalLounge, /id="loungeChefConfigBtn" onclick="openFoodSafetyChefConfig\(\)"/);
    assert.match(modalLounge, /id="modalFoodSafetyChefConfig"/);
    assert.match(modalLounge, /id="foodSafetyChefRole"/);
    assert.match(modalLounge, /id="foodSafetyChefName"/);
    assert.match(jsLounge, /quickNavGroup\.style\.display = \(screenName === 'foodsafety' \|\| screenName === 'movement' \|\| screenName === 'recipe'\) \? 'none' : 'flex'/);
    assert.match(jsLounge, /chefConfigBtn\.classList\.toggle\('hidden', screenName !== 'foodsafety'\)/);
    assert.match(jsLounge, /getFoodSafetyChefs\(token,/);
    assert.match(jsLounge, /saveFoodSafetyChef\(token, chef\)/);
    assert.match(jsLounge, /deleteFoodSafetyChef\(token, rowNumber,/);
});

test('Lounge Movement opens the FoodSafetyLog workspace and exports all filtered rows', () => {
    const modalLounge = fs.readFileSync(path.join(__dirname, '..', 'modal_lounge.html'), 'utf8');
    const jsLounge = fs.readFileSync(path.join(__dirname, '..', 'js_module_lounge.html'), 'utf8');
    const backend = fs.readFileSync(path.join(__dirname, '..', 'code.gs'), 'utf8');

    assert.match(modalLounge, /onclick="openLoungeFoodSafetyInventoryWorkspace\(\)"/);
    assert.match(modalLounge, /id="loungeStockTableBody"/);
    assert.match(modalLounge, /id="loungeFoodSafetyInventoryWorkspace"/);
    assert.match(modalLounge, /body:not\(\.light-mode\) #loungeFoodSafetyInventoryWorkspace/);
    assert.match(modalLounge, /id="loungeInventoryStartDate"/);
    assert.match(modalLounge, /id="loungeInventoryEndDate"/);
    assert.match(modalLounge, /id="loungeInventoryTableBody"/);
    assert.match(modalLounge, /id="loungeMovementExportReason"/);
    assert.match(jsLounge, /\.getLoungeFoodSafetyInventoryPage\(token, filters\)/);
    assert.match(jsLounge, /localStorage\.getItem\('lounge_stock_cache'\)/);
    assert.match(jsLounge, /\.updateLoungeFoodSafetyInventoryRow\(token, rowNumber, version, payload\)/);
    assert.match(jsLounge, /\.deleteLoungeFoodSafetyInventoryRow\(loungeInventoryToken\(\), row\.rowNumber, row\.version\)/);
    assert.match(jsLounge, /getAllLoungeInventoryRowsForExport/);
    assert.match(jsLounge, /rows\.forEach\(function \(row\)/);
    assert.match(backend, /function getLoungeFoodSafetyInventoryPage\(token, options\)/);
    assert.match(backend, /warehouseResolveAuthorizedBranch_\(actor, currentStore\)/);
});

test('Movement CSV keeps Dynamics 365 columns and exports every row with negative quantities', () => {
    const jsLounge = fs.readFileSync(path.join(__dirname, '..', 'js_module_lounge.html'), 'utf8');
    const start = jsLounge.indexOf('function buildLoungeMovementCsvContent(rows, warehouse, reason, exportDate) {');
    const end = jsLounge.indexOf('\n        window.buildLoungeMovementCsvContent', start);
    assert.ok(start >= 0 && end > start, 'CSV serializer should be extractable for testing');
    const context = {};
    vm.createContext(context);
    vm.runInContext(
        jsLounge.slice(start, end) + '\nthis.buildLoungeMovementCsvContent = buildLoungeMovementCsvContent;',
        context
    );

    const csv = context.buildLoungeMovementCsvContent([
        { code: 'SKU-1', quantity: 2, rowNumber: 2 },
        { code: 'SKU-2', quantity: -3, rowNumber: 3 }
    ], { code: 'RGSTBP', wh: 'WH-A', site: 'SITE-A' }, 'CO01', '2026-11-04');
    const lines = csv.replace(/^\uFEFF/, '').split('\r\n');
    assert.equal(lines.length, 3);
    assert.equal(lines[0].split(';').length, 17);
    assert.equal(lines[1].split(';')[0], 'SKU-1');
    assert.equal(lines[1].split(';')[1], '-2');
    assert.equal(lines[1].split(';')[3], '2026-11-04');
    assert.equal(lines[1].split(';')[15], 'CO01');
    assert.equal(lines[2].split(';')[1], '-3');
    assert.throws(() => context.buildLoungeMovementCsvContent([
        { code: 'BAD', quantity: 'not-a-number', rowNumber: 12 }
    ], { code: 'RGSTBP' }, 'CO01', '2026-11-04'), /12/);
});

test('Printed cooking records use configured chefs for both shifts without hardcoded staff fallbacks', () => {
    const printModule = fs.readFileSync(path.join(__dirname, '..', 'js_module_print.html'), 'utf8');
    const start = printModule.indexOf('function generateCookingData(rawList, customStaffList) {');
    const separator = /\r?\n\s*\/\* =+\r?\n\s*CÁC HÀM TẠO BẢNG HTML/.exec(printModule.slice(start));
    const end = separator ? start + separator.index : -1;
    assert.ok(start >= 0 && end > start, 'generateCookingData should be extractable for testing');

    const math = Object.create(Math);
    math.random = () => 0.25;
    const context = { Math: math };
    context.window = context;
    vm.createContext(context);
    vm.runInContext(
        printModule.slice(start, end) + '\nthis.generateCookingData = generateCookingData;',
        context
    );

    const dishes = Array.from({ length: 13 }, (_, index) => ({
        code: `D${index}`,
        name: `Dish ${index}`,
        qty: 2,
        details: `Ingredients ${index}`
    }));
    const emptyStaff = context.generateCookingData(dishes, []);
    assert.equal(emptyStaff.length, 13);
    assert.ok(emptyStaff.every(item => item.staff === ''));

    const oneChef = context.generateCookingData(dishes, ['Chef One']);
    assert.ok(oneChef.every(item => item.staff === 'Chef One'));

    const twoChefs = context.generateCookingData(dishes, ['Chef One', 'Chef Two']);
    assert.equal(new Set(twoChefs.slice(0, 12).map(item => item.staff)).size, 1);
    assert.equal(new Set(twoChefs.slice(12).map(item => item.staff)).size, 1);
    assert.notEqual(twoChefs[0].staff, twoChefs[12].staff);
});

test('Lounge Foods Safety Log supports row checkboxes and select-all on the current page', () => {
    const modalLounge = fs.readFileSync(path.join(__dirname, '..', 'modal_lounge.html'), 'utf8');
    const jsLounge = fs.readFileSync(path.join(__dirname, '..', 'js_module_lounge.html'), 'utf8');
    const backend = fs.readFileSync(path.join(__dirname, '..', 'code.gs'), 'utf8');

    assert.match(modalLounge, /id="loungeInventorySelectAll"/);
    assert.match(modalLounge, /onchange="toggleLoungeInventorySelectAll\(this\)"/);
    assert.match(modalLounge, /id="loungeInventoryDeleteSelectedBtn"/);
    assert.match(jsLounge, /lounge-inventory-row-check/);
    assert.match(jsLounge, /toggleLoungeInventoryRow/);
    assert.match(jsLounge, /toggleLoungeInventorySelectAll/);
    assert.match(jsLounge, /deleteLoungeInventorySelectedRows/);
    assert.match(jsLounge, /Xóa \$\{selectedRows\.length\} dòng đã chọn/);
    assert.match(jsLounge, /3000/);
    assert.match(jsLounge, /attempt < 3/);
    assert.match(backend, /function deleteLoungeFoodSafetyInventoryRows\(token, targets\)/);
    assert.match(backend, /Chỉ có thể xóa tối đa 100 dòng mỗi lần/);
});

test('Lounge overview exposes Foods Safety Log card with Store/date filters, Movement CSV, and Excel export', () => {
    const modalLounge = fs.readFileSync(path.join(__dirname, '..', 'modal_lounge.html'), 'utf8');
    const jsLounge = fs.readFileSync(path.join(__dirname, '..', 'js_module_lounge.html'), 'utf8');

    assert.match(modalLounge, /id="loungeOverviewFoodSafetyLogCard"/);
    assert.match(modalLounge, /onclick="openLoungeFoodSafetyInventoryWorkspace\('log'\)"/);
    assert.match(modalLounge, /7\. Foods Safety Log/);
    assert.match(modalLounge, /id="loungeInventoryExportExcelBtn"/);
    assert.match(modalLounge, /onclick="exportLoungeFoodSafetyExcel\(\)"/);
    assert.match(modalLounge, /id="loungeInventorySearch"/);
    assert.match(modalLounge, /setLoungeInventoryDatePreset\('all'\)/);
    assert.match(jsLounge, /window\.exportLoungeFoodSafetyExcel\s*=/);
    assert.match(jsLounge, /window\.setLoungeInventoryDatePreset\s*=/);

    const start = jsLounge.indexOf('function buildLoungeFoodSafetyExcelRows(rows) {');
    const end = jsLounge.indexOf('\n        window.buildLoungeFoodSafetyExcelRows', start);
    assert.ok(start >= 0 && end > start, 'Excel row builder should be extractable for testing');
    const context = {};
    vm.createContext(context);
    vm.runInContext(
        jsLounge.slice(start, end) + '\nthis.buildLoungeFoodSafetyExcelRows = buildLoungeFoodSafetyExcelRows;',
        context
    );
    const aoa = context.buildLoungeFoodSafetyExcelRows([
        {
            date: '19/10/2026', time: '15:13', code: 'F169266', name: 'Bánh Donut đường (Pc)',
            unit: 'PCS', quantity: '1', cat2: '102 - FRESH FOOD', cat3: '10205 - BAKERY',
            brand: 'Annam Gourmet', origin: 'VNM', cat5: '102050203 - PASTRY_TRAD', store: 'RGSTBP'
        }
    ]);
    assert.equal(aoa.length, 2);
    assert.deepEqual(Array.from(aoa[0]), [
        'Date', 'Time', 'Item Code', 'Item Name', 'Unit', 'Quantity',
        'Cat 2', 'Cat 3', 'Brand', 'Origin', 'Cat 5', 'Store'
    ]);
    assert.equal(aoa[1][2], 'F169266');
    assert.equal(aoa[1][5], 1);
    assert.equal(aoa[1][11], 'RGSTBP');
});
