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

test('Chef settings replace the quick nav only while the Step 3 screen is active', () => {
    const modalLounge = fs.readFileSync(path.join(__dirname, '..', 'modal_lounge.html'), 'utf8');
    const jsLounge = fs.readFileSync(path.join(__dirname, '..', 'js_module_lounge.html'), 'utf8');

    assert.match(modalLounge, /id="loungeQuickNavGroup"/);
    assert.match(modalLounge, /id="loungeChefConfigBtn" onclick="openFoodSafetyChefConfig\(\)"/);
    assert.match(modalLounge, /id="modalFoodSafetyChefConfig"/);
    assert.match(modalLounge, /id="foodSafetyChefRole"/);
    assert.match(modalLounge, /id="foodSafetyChefName"/);
    assert.match(jsLounge, /quickNavGroup\.style\.display = screenName === 'foodsafety' \? 'none' : 'flex'/);
    assert.match(jsLounge, /getFoodSafetyChefs\(token,/);
    assert.match(jsLounge, /saveFoodSafetyChef\(token, chef\)/);
    assert.match(jsLounge, /deleteFoodSafetyChef\(token, rowNumber,/);
});

test('Printed cooking records use configured chefs for both shifts without hardcoded staff fallbacks', () => {
    const printModule = fs.readFileSync(path.join(__dirname, '..', 'js_module_print.html'), 'utf8');
    const start = printModule.indexOf('function generateCookingData(rawList, customStaffList) {');
    const end = printModule.indexOf('\n                /* =========================================\n                  CÁC HÀM TẠO BẢNG HTML', start);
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
