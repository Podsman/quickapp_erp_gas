const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function createFoodSafetyBackend() {
    const math = Object.create(Math);
    math.random = () => 0.25;
    const context = {
        Math: math,
        SpreadsheetApp: {
            getActiveSpreadsheet() {
                return { getId: () => 'test' };
            }
        },
        Logger: { log() {} }
    };
    vm.createContext(context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'code.gs'), 'utf8'), context);
    return context;
}

function foodSafetyLogRow(code, name, quantity, cat2, cat3) {
    const row = Array(12).fill('');
    row[0] = '2026-11-04';
    row[1] = '08:30';
    row[2] = code;
    row[3] = name;
    row[4] = 'g';
    row[5] = quantity;
    row[6] = cat2;
    row[7] = cat3;
    row[8] = 'Supplier';
    row[9] = 'VNM';
    row[11] = 'RGSTBP';
    return row;
}

test('Step 1 keeps FoodSafetyLog rows and adds only missing AutomateConfig codes with configured random quantities', () => {
    const backend = createFoodSafetyBackend();
    const logRows = [
        ['Date', 'Time', 'Product ID', 'Product Name', 'Unit', 'Quantity', 'Cat2', 'Cat3', 'Brand', 'Origin', 'Cat5', 'Store'],
        foodSafetyLogRow('SKU-FRESH', 'Fresh logged item', 750, '102 - FRESH FOOD', '10207 - BUTCHERY'),
        foodSafetyLogRow('SKU-FRESH', 'Fresh logged item second lot', 125, '102 - FRESH FOOD', '10207 - BUTCHERY'),
        foodSafetyLogRow('SKU-DRY', 'Dry logged item', 4, '101 - DRY FOOD', '10102 - GROCERY')
    ];
    const configRows = [
        ['Bước 1.1'],
        ['SKU-FRESH', 'Configured duplicate', '500-1000', 'g', '102 - FRESH FOOD', '10207 - BUTCHERY'],
        ['SKU-NEW-FRESH', 'Configured fresh item', '500-1000', 'g', '102 - FRESH FOOD', '10207 - BUTCHERY'],
        ['SKU-NEW-FRESH', 'Duplicate configured row', '700-900', 'g', '102 - FRESH FOOD', '10207 - BUTCHERY'],
        ['F166144', 'Tôm sú biển tươi (g)', '1000-1200', 'g', '102 - FRESH FOOD', '10208 - SEAFOOD'],
        ['Bước 1.2'],
        ['SKU-DRY', 'Configured dry duplicate', '3-7', 'g', '101 - DRY FOOD', '10102 - GROCERY'],
        ['SKU-NEW-DRY', 'Configured dry item', '3-7', 'g', '101 - DRY FOOD', '10102 - GROCERY']
    ];

    const rows = backend.buildSingleDayFoodSafetyData_(
        '20261104',
        '04/11/2026',
        'RGSTBP',
        logRows,
        configRows,
        () => ({}),
        'GMT+7'
    );
    const step1 = rows.filter(item => item.type === 'FRESH' || item.type === 'DRY');
    const findByCode = code => step1.filter(item => item.code === code);

    assert.deepEqual(Array.from(findByCode('SKU-FRESH'), item => item.qty), [750, 125]);
    assert.deepEqual(Array.from(findByCode('SKU-DRY'), item => item.qty), [4]);
    assert.equal(findByCode('SKU-NEW-FRESH').length, 1);
    assert.ok(findByCode('SKU-NEW-FRESH')[0].qty >= 500 && findByCode('SKU-NEW-FRESH')[0].qty <= 1000);
    assert.equal(findByCode('SKU-NEW-DRY').length, 1);
    assert.ok(findByCode('SKU-NEW-DRY')[0].qty >= 3 && findByCode('SKU-NEW-DRY')[0].qty <= 7);
    assert.equal(findByCode('F166144').length, 1);
    assert.ok(findByCode('F166144')[0].qty >= 1000 && findByCode('F166144')[0].qty <= 1200);
});

test('Day 4 (04/11/2026) of RGSTBP matches US-locale Date(2026, 3, 11) and 4/11/2026 in FoodSafetyLog and combines Step 1.1, 1.2, 2, 3 with AutomateConfig', () => {
    const backend = createFoodSafetyBackend();

    function makeLogRow(dateVal, code, name, unit, qty, cat2, cat3, brand, origin, cat5, store = 'RGSTBP') {
        return [dateVal, '08:47', code, name, unit, qty, cat2, cat3, brand, origin, cat5, store];
    }

    // Simulate US-locale Google Sheet parsing "04/11/2026" as April 11, 2026 (new Date(2026, 3, 11)) or string "4/11/2026"
    const usParsedNov4 = new Date(2026, 3, 11, 8, 0, 0);
    const logRows = [
        ['Date', 'Time', 'Product ID', 'Product Name', 'Unit', 'Quantity', 'Cat2', 'Cat3', 'Brand', 'Origin', 'Cat5', 'Store'],
        // Delicatessen smoked salmon (PCS) -> should NOT be added to raw salmon fillet gram total
        makeLogRow(usParsedNov4, 'F142365', 'Cá hồi xông khói (150g)', 'PCS', 1, '102 - FRESH FOOD', '10203 - DELICATESSEN', 'Montclair', 'VNM', '102030102 - MEAL READY TO EAT / HEAT_SS'),
        makeLogRow(usParsedNov4, 'F142364', 'Cá hồi xông khói thì là (150g)', 'PCS', 1, '102 - FRESH FOOD', '10203 - DELICATESSEN', 'Montclair', 'VNM', '102030102 - MEAL READY TO EAT / HEAT_SS'),
        // Vegetables
        makeLogRow(usParsedNov4, 'F104401', 'Rau Xà Lách Romaine VietGAP (g)', 'G', 848, '102 - FRESH FOOD', '10206 - FRUITS & VEGETABLES', 'Dalatfresh', 'VNM', '102060202 - VEGETABLES _LEAF'),
        // Raw Salmon Fillet (1102g)
        makeLogRow(usParsedNov4, 'F202396', 'AG Cá hồi Fillet Vimex (g)', 'G', 1102, '102 - FRESH FOOD', '10208 - SEAFOOD', 'Vimex', 'VNM', '102080101 - SEA FISH'),
        // Eggs -> should NOT be added to chicken_parts
        makeLogRow(usParsedNov4, 'F184472', 'Trứng gà tươi Dabaco Vỉ 10 (pcs)', 'PCS', 1, '102 - FRESH FOOD', '10201 - DAIRY AND CHILLED FOOD', 'Dabaco', 'VNM', '102011001 - CHICKEN'),
        // Pork rows (485 + 469 + 418 + 378 + 520 = 2270g)
        makeLogRow(usParsedNov4, 'F207649', 'Sườn non heo Meat Deli (g)', 'G', 485, '102 - FRESH FOOD', '10207 - BUTCHERY', 'Meat Deli', 'VNM', '102070103 - PORK_SS'),
        makeLogRow(usParsedNov4, 'F207650', 'Nạc nọng phú quý Meat Deli (g)', 'G', 469, '102 - FRESH FOOD', '10207 - BUTCHERY', 'Meat Deli', 'VNM', '102070103 - PORK_SS'),
        makeLogRow(usParsedNov4, 'F207651', 'Nạc dăm đầu giòn Meat Deli (g)', 'G', 418, '102 - FRESH FOOD', '10207 - BUTCHERY', 'Meat Deli', 'VNM', '102070103 - PORK_SS'),
        makeLogRow(usParsedNov4, 'F207655', 'Thịt heo xay đặc biệt Meat Deli (g)', 'G', 378, '102 - FRESH FOOD', '10207 - BUTCHERY', 'Meat Deli', 'VNM', '102070103 - PORK_SS'),
        makeLogRow(usParsedNov4, 'F207656', 'Thịt vai heo Meat Deli (g)', 'G', 520, '102 - FRESH FOOD', '10207 - BUTCHERY', 'Meat Deli', 'VNM', '102070103 - PORK_SS'),
        // Chicken rows (1370 + 632 + 1200 + 1238 + 544 + 668 + 1682 + 1688 = 9022g)
        makeLogRow(usParsedNov4, 'F158995', 'Ức gà phile Ogari (g)', 'G', 1370, '102 - FRESH FOOD', '10207 - BUTCHERY', 'Luong Hue', 'VNM', '102070107 - CHICKEN_SS'),
        makeLogRow(usParsedNov4, 'F158993', 'Đùi tỏi gà Ogari (g)', 'G', 632, '102 - FRESH FOOD', '10207 - BUTCHERY', 'Luong Hue', 'VNM', '102070107 - CHICKEN_SS'),
        makeLogRow(usParsedNov4, 'F158994', 'Má đùi gà Ogari (g)', 'G', 1200, '102 - FRESH FOOD', '10207 - BUTCHERY', 'Luong Hue', 'VNM', '102070107 - CHICKEN_SS'),
        makeLogRow(usParsedNov4, 'F158995', 'Ức gà phile Ogari (g)', 'G', 1238, '102 - FRESH FOOD', '10207 - BUTCHERY', 'Luong Hue', 'VNM', '102070107 - CHICKEN_SS'),
        makeLogRow(usParsedNov4, 'F158991', 'Cánh gà Ogari (g)', 'G', 544, '102 - FRESH FOOD', '10207 - BUTCHERY', 'Luong Hue', 'VNM', '102070107 - CHICKEN_SS'),
        makeLogRow(usParsedNov4, 'F158993', 'Đùi tỏi gà Ogari (g)', 'G', 668, '102 - FRESH FOOD', '10207 - BUTCHERY', 'Luong Hue', 'VNM', '102070107 - CHICKEN_SS'),
        makeLogRow(usParsedNov4, 'F158994', 'Má đùi gà Ogari (g)', 'G', 1682, '102 - FRESH FOOD', '10207 - BUTCHERY', 'Luong Hue', 'VNM', '102070107 - CHICKEN_SS'),
        makeLogRow(usParsedNov4, 'F158992', 'Đùi gà tháo khớp Ogari (g)', 'G', 1688, '102 - FRESH FOOD', '10207 - BUTCHERY', 'Luong Hue', 'VNM', '102070107 - CHICKEN_SS'),
        // Sausage rows (280 + 308 + 308 + 335 + 318 + 380 + 274 = 2203g)
        makeLogRow(usParsedNov4, 'F159865', 'MTC xúc xích cà ri gà (g)', 'G', 280, '102 - FRESH FOOD', '10207 - BUTCHERY', 'Montclair', 'VNM', '102070111 - POULTRY SAUSAGE_SS'),
        makeLogRow(usParsedNov4, 'F107006', 'MTC xúc xích Toulouse MTC (g)', 'G', 308, '102 - FRESH FOOD', '10207 - BUTCHERY', 'Montclair', 'VNM', '102070104 - SAUSAGE / MERGUEZ_SS'),
        makeLogRow(usParsedNov4, 'F200177', 'Xúc xích Toulouse xông khói (g)', 'G', 308, '102 - FRESH FOOD', '10207 - BUTCHERY', 'Montclair', 'VNM', '102070104 - SAUSAGE / MERGUEZ_SS'),
        makeLogRow(usParsedNov4, 'F159864', 'MTC xúc xích vịt (g)', 'G', 335, '102 - FRESH FOOD', '10207 - BUTCHERY', 'Montclair', 'VNM', '102070111 - POULTRY SAUSAGE_SS'),
        makeLogRow(usParsedNov4, 'F159866', 'MTC xúc xích gừng ớt (g)', 'G', 318, '102 - FRESH FOOD', '10207 - BUTCHERY', 'Montclair', 'VNM', '102070104 - SAUSAGE / MERGUEZ_SS'),
        makeLogRow(usParsedNov4, 'F159864', 'MTC xúc xích vịt (g)', 'G', 380, '102 - FRESH FOOD', '10207 - BUTCHERY', 'Montclair', 'VNM', '102070111 - POULTRY SAUSAGE_SS'),
        makeLogRow(usParsedNov4, 'F200177', 'Xúc xích Toulouse xông khói (g)', 'G', 274, '102 - FRESH FOOD', '10207 - BUTCHERY', 'Montclair', 'VNM', '102070104 - SAUSAGE / MERGUEZ_SS'),
        // Other store row on same date -> should be excluded for RGSTBP
        makeLogRow(usParsedNov4, 'F999999', 'Other store item', 'G', 999, '102 - FRESH FOOD', '10207 - BUTCHERY', 'Other', 'VNM', '102070103 - PORK_SS', 'RGSAP')
    ];

    const configRows = [
        ['Bước 1.1'],
        ['Product Id', 'Product Name', 'Quantity', 'Unit', 'Cat2', 'Cat3', 'Brand name', 'Original Location', 'Exp date', 'Người chế biến'],
        ['F160001', 'Bánh Mì Baguette Artisane Nửa Ổ (Pcs)', '(3-6) Pcs', 'Pcs', '102 - FRESH FOOD', '10205 - BAKERY', 'Montclair', 'VNM', 'Sử dụng trong ngày', 'Head chef', 'Mạnh Cường', 'RGSTBP'],
        ['F142349', 'Bánh Panini (Pc)', '(1-4) Pcs', 'Pcs', '102 - FRESH FOOD', '10205 - BAKERY', 'Montclair', 'VNM', 'Sử dụng trong ngày', 'Chef', 'Thu Hương', 'RGSTBP'],
        ['F205705', 'Bánh Sừng Trâu (Pc)', '(1-3) Pcs', 'Pcs', '102 - FRESH FOOD', '10205 - BAKERY', 'Montclair', 'VNM', 'Sử dụng trong ngày', '', '', 'RGSTBP'],
        ['Bước 1.2'],
        ['Product Id', 'Product Name', 'Quantity', 'Unit', 'Cat2', 'Cat3', 'Brand name', 'Original Location', 'Exp date'],
        ['398389', 'Gạo ST 25 hữu cơ MM Bio, 5kg', '(500 - 1000) g', 'g', '101 - DRY FOOD', '10102 - SALTY GROCERY', 'Mega Market', 'VNM', 'Xem trên bao bì sản phẩm'],
        ['Bước 2'],
        ['Product Id', 'Product Name', 'Quantity', 'Unit', 'Details', 'Cat3', 'Brand name', 'Original Location', 'Exp Date'],
        ['F167398', 'Combo bánh mì nguội kẹp', 'Theo số lượng bước 1 của mã F160001', 'Pcs', '(Bánh mì, Phơ mai, Ức gà nướng)', '', '', '', 'Sử dụng trong ngày'],
        ['F202375', 'Combo bánh sừng trâu lạnh', 'Theo số lượng bước 1 của mã F205705', 'Pcs', '(Bánh sừng trâu, Phơ mai, Xốt mayonaise)', '', '', '', 'Sử dụng trong ngày'],
        ['F169024', 'Combo bánh mì kẹp nướng', 'Theo số lượng bước 1 của mã F142349', 'Pcs', '(Bánh mì Panini, Phơ mai, Xốt mayonaise)', '', '', '', 'Sử dụng trong ngày'],
        ['F166141', 'Món thịt heo (g)', 'theo số lượng bước 1', 'g', '(Sườn heo, Thịt ba rọi, Thịt má, Thịt băm, Thịt nạc vai, Gia vị, Xốt BBQ)', '', '', '', 'Sử dụng trong ngày'],
        ['F166135', 'Món thịt gà (g)', 'theo số lượng bước 1', 'g', '(Má đùi gà, Đùi tỏi gà, Đùi gà góc tư, Ức gà, Gia vị, Xốt BBQ)', '', '', '', 'Sử dụng trong ngày'],
        ['F166139', 'Xúc xích (g)', 'theo số lượng bước 1', 'g', '(Xúc xích tươi, Gia vị, Lá thơm, Dầu Olive)', '', '', '', 'Sử dụng trong ngày'],
        ['F166132', 'Món thịt bò (g)', 'theo số lượng bước 1', 'g', '(Thịt bò bằm, Thịt thăn Ngoại)', '', '', '', 'Sử dụng trong ngày'],
        ['F205747', 'Món cá phi lê đặc biệt (g)', 'theo số lượng bước 1', 'g', '(Cá hồi fillet, Bơ nấu, Tỏi, Dầu Olive, Xốt thì là)', '', '', '', 'Sử dụng trong ngày'],
        ['F205748', 'Món cá phi lê (g)', 'theo số lượng bước 1', 'g', '(Cá basa fillet, Bột chiên giòn)', '', '', '', 'Sử dụng trong ngày'],
        ['F166144', 'Hải sản (g)', 'theo số lượng bước 1', 'g', '(Tôm sú, Cá Biển, Gia vị)', '', '', '', 'Sử dụng trong ngày'],
        ['F166148', 'Gà quay nguyên con (g)', 'theo số lượng bước 1', 'g', '(Gà sạch nguyên con, Dầu ăn)', '', '', '', 'Sử dụng trong ngày']
    ];

    const displayLog = logRows.map((r, i) => i === 0 ? r : ['4/11/2026', '08:47', r[2], r[3], r[4], String(r[5]), r[6], r[7], r[8], r[9], r[10], r[11]]);

    const rows = backend.buildSingleDayFoodSafetyData_(
        '20261104',
        '04/11/2026',
        'RGSTBP',
        logRows,
        configRows,
        () => ({}),
        'GMT+7',
        displayLog
    );

    const freshRows = rows.filter(r => r.type === 'FRESH');
    const dryRows = rows.filter(r => r.type === 'DRY');
    const cookingRows = rows.filter(r => r.type === 'COOKING');

    // 25 RGSTBP fresh rows from FoodSafetyLog + 3 missing from AutomateConfig Bước 1.1 = 28 (no hardcoded fake items)
    assert.equal(freshRows.length, 28);
    assert.equal(freshRows[0].time, '08:47');
    assert.ok(!freshRows.some(r => r.code === 'F999999'), 'Should not include RGSAP store rows');
    assert.ok(!freshRows.some(r => r.code === 'F158986'), 'Should not inject hardcoded fake whole chicken');
    assert.ok(!freshRows.some(r => r.code === 'F105160'), 'Should not inject hardcoded fake beef');

    // Step 1.2 has the configured dry item
    assert.equal(dryRows.length, 1);
    assert.equal(dryRows[0].code, '398389');

    // Step 2 bakery combos match exact Step 1 quantities of F160001, F205705, F142349
    const byFreshCode = Object.fromEntries(freshRows.map(r => [r.code, r]));
    const byDishCode = Object.fromEntries(cookingRows.map(r => [r.code, r]));
    assert.equal(byDishCode['F167398'].qty, byFreshCode['F160001'].qty);
    assert.equal(byDishCode['F202375'].qty, byFreshCode['F205705'].qty);
    assert.equal(byDishCode['F169024'].qty, byFreshCode['F142349'].qty);
    assert.equal(byDishCode['F166141'].qty, 2270); // Pork exact sum including Nạc nọng F207650
    assert.equal(byDishCode['F166135'].qty, 9022); // Chicken parts exact sum excluding chicken curry sausage & eggs
    assert.equal(byDishCode['F166139'].qty, 2203); // Sausage exact sum including poultry sausages
    assert.equal(byDishCode['F205747'].qty, 1102); // Salmon fillet exact sum excluding smoked salmon PCS
    assert.equal(byDishCode['F166132'], undefined); // Beef was 0 in Step 1 -> not fabricated as 2500g
    assert.equal(byDishCode['F205748'], undefined); // Basa fish was 0 in Step 1
    assert.equal(byDishCode['F166144'], undefined); // Seafood was 0 in Step 1
    assert.equal(byDishCode['F166148'], undefined); // Whole chicken was 0 in Step 1
});

