const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

test('view_dashboard_hub.html has Print label card calling openPrintLabelModal', () => {
    const hubHtml = fs.readFileSync(path.join(__dirname, '..', 'view_dashboard_hub.html'), 'utf8');
    assert.match(hubHtml, /<span class="max-w-full whitespace-normal break-words leading-tight"[^>]*>Print label<\/span>/);
    assert.match(hubHtml, /text-xs font-bold text-slate-800 flex flex-wrap items-center justify-center gap-1\.5/);
    assert.match(hubHtml, /onclick="openPrintLabelModal\(\)"/);
    assert.match(hubHtml, /id="hubPosStat"[^>]*>\s*MỞ\s*<\/span>/);
});

test('modal_print.html contains printLabelModal with all 5 formats and live preview elements', () => {
    const modalHtml = fs.readFileSync(path.join(__dirname, '..', 'modal_print.html'), 'utf8');
    assert.match(modalHtml, /id="printLabelModal"/);
    assert.match(modalHtml, /selectPrintLabelType\('38x40'\)/);
    assert.match(modalHtml, /selectPrintLabelType\('77x42'\)/);
    assert.match(modalHtml, /selectPrintLabelType\('qr'\)/);
    assert.match(modalHtml, /selectPrintLabelType\('sticker'\)/);
    assert.match(modalHtml, /selectPrintLabelType\('barcode'\)/);
    assert.match(modalHtml, /id="labelNameEn"/);
    assert.match(modalHtml, /id="labelNameVn"/);
    assert.match(modalHtml, /id="labelPrice"/);
    assert.match(modalHtml, /id="labelSku"/);
    assert.match(modalHtml, /id="labelBarcode"/);
    assert.match(modalHtml, /id="labelUnit"/);
    assert.match(modalHtml, /id="labelDate"/);
    assert.match(modalHtml, /id="labelPreviewCard"/);
    assert.match(modalHtml, /id="labelPrintHiddenIframe"/);
    assert.match(modalHtml, /executePrintLabelsNow\(\)/);
});

test('js_module_print.html script parses cleanly and exports print label suite', () => {
    const printHtml = fs.readFileSync(path.join(__dirname, '..', 'js_module_print.html'), 'utf8');
    const scripts = Array.from(printHtml.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi));
    assert.equal(scripts.length, 1);
    const source = scripts[0][1];
    assert.doesNotThrow(() => new Function(source));

    assert.match(source, /window\.openPrintLabelModal\s*=\s*openPrintLabelModal/);
    assert.match(source, /window\.closePrintLabelModal\s*=\s*closePrintLabelModal/);
    assert.match(source, /window\.selectPrintLabelType\s*=\s*selectPrintLabelType/);
    assert.match(source, /window\.loadSampleMathieuLabel\s*=\s*loadSampleMathieuLabel/);
    assert.match(source, /window\.executePrintLabelsNow\s*=\s*executePrintLabelsNow/);
    assert.match(source, /window\.generateCode128Svg\s*=\s*generateCode128Svg/);
    assert.match(source, /window\.generateLabelQrSvg\s*=\s*generateLabelQrSvg/);
});

test('generateCode128Svg creates valid SVG with bars and human-readable text', () => {
    const printHtml = fs.readFileSync(path.join(__dirname, '..', 'js_module_print.html'), 'utf8');
    const scripts = Array.from(printHtml.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi));
    const source = scripts[0][1];

    const context = { window: {}, document: { getElementById: () => null }, console };
    const fn = new Function('window', 'document', 'console', source);
    fn(context.window, context.document, context.console);

    const svg = context.window.generateCode128Svg('3092719700330', 36, true);
    assert.ok(svg.includes('<svg'), 'contains svg root');
    assert.ok(svg.includes('<rect'), 'contains barcode bar rects');
    assert.ok(svg.includes('3092719700330'), 'contains barcode text');
});

test('sample Mathieu Teisseire label contains exact reference image details', () => {
    const printHtml = fs.readFileSync(path.join(__dirname, '..', 'js_module_print.html'), 'utf8');
    assert.match(printHtml, /Mathieu Teisseire/);
    assert.match(printHtml, /Syrup Grenadine/);
    assert.match(printHtml, /700Ml/);
    assert.match(printHtml, /Si Rô Grenadine Hiệu/);
    assert.match(printHtml, /Teisseire Barman 70Cl/);
    assert.match(printHtml, /196000/);
    assert.match(printHtml, /B102885/);
    assert.match(printHtml, /3092719700330/);
    assert.match(printHtml, /01\/12\/25/);
});

test('printLabelModal has top-tier z-index 100095 and read-only batch table layout', () => {
    const modalHtml = fs.readFileSync(path.join(__dirname, '..', 'modal_print.html'), 'utf8');
    assert.match(modalHtml, /z-\[100095\]/);
    assert.match(modalHtml, /z-index:\s*100095\s*!important/);
    assert.match(modalHtml, /id="labelBatchTableBody"/);
    assert.match(modalHtml, /id="labelAccountPriceInfo"/);
    assert.match(modalHtml, /addMultipleSkusToPrintBatch/);
    assert.match(modalHtml, /clearPrintLabelBatch/);
});

test('resolveProductPriceByAccount retrieves correct price according to account region', () => {
    const printHtml = fs.readFileSync(path.join(__dirname, '..', 'js_module_print.html'), 'utf8');
    const scripts = Array.from(printHtml.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi));
    const source = scripts[0][1];

    const context = {
        window: {
            storeConfig: { priceRegion: 'HN', branch: 'RGSHN' }
        },
        document: { getElementById: () => null },
        console
    };
    const fn = new Function('window', 'document', 'console', source);
    fn(context.window, context.document, context.console);

    const sampleProd = {
        sku: 'TEST01',
        pHN: 250000,
        pHCM: 280000
    };

    // Hanoi configuration
    const priceHn = context.window.resolveProductPriceByAccount(sampleProd);
    assert.equal(priceHn, 250000);

    // Switch account to HCM
    context.window.storeConfig.priceRegion = 'HCM';
    context.window.storeConfig.branch = 'RGSTBP';
    const priceHcm = context.window.resolveProductPriceByAccount(sampleProd);
    assert.equal(priceHcm, 280000);
});

test('addMultipleSkusToPrintBatch adds multiple items separated by commas, spaces or newlines', () => {
    const printHtml = fs.readFileSync(path.join(__dirname, '..', 'js_module_print.html'), 'utf8');
    const scripts = Array.from(printHtml.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi));
    const source = scripts[0][1];

    const dom = {
        labelProductSearchInput: { value: '' },
        labelSearchResultsDropdown: { classList: { add: () => {}, remove: () => {} } },
        labelBatchTableBody: { innerHTML: '' },
        labelBatchCountBadge: { innerText: '' },
        labelPrintMainBtnText: { innerText: '' },
        labelAccountPriceInfo: { innerHTML: '' },
        labelPreviewCard: { style: {}, innerHTML: '' },
        labelDimensionBadge: { innerText: '' },
        labelQuantity: { value: '1' }
    };

    const context = {
        window: {
            storeConfig: { priceRegion: 'HN', branch: 'RGSHN' },
            allProducts: [
                { id: 'F132065', sku: 'F132065', barcode: '8930001', nameEn: 'Item F132065 EN', nameVn: 'San Pham F132065 VN', pHN: 150000, pHCM: 160000, unit: 'chai' },
                { id: 'B102885', sku: 'B102885', barcode: '3092719700330', nameEn: 'Mathieu Teisseire Grenadine', nameVn: 'Siro Teisseire', pHN: 196000, pHCM: 196000, unit: 'pcs' },
                { id: 'AG-CHE-01', sku: 'AG-CHE-01', barcode: '3254550012011', nameEn: 'Brie Cheese', nameVn: 'Pho mai Brie', pHN: 185000, pHCM: 190000, unit: 'hop' }
            ]
        },
        document: {
            getElementById: (id) => dom[id] || null,
            body: { style: {} }
        },
        console
    };

    const fn = new Function('window', 'document', 'console', source);
    fn(context.window, context.document, context.console);

    // Call addMultipleSkusToPrintBatch with multiple codes separated by commas, spaces and newlines
    context.window.addMultipleSkusToPrintBatch("F132065, B102885\nAG-CHE-01");

    // Check table body HTML was populated with 3 rows
    assert.ok(dom.labelBatchTableBody.innerHTML.includes('F132065'));
    assert.ok(dom.labelBatchTableBody.innerHTML.includes('B102885'));
    assert.ok(dom.labelBatchTableBody.innerHTML.includes('AG-CHE-01'));
    assert.ok(dom.labelBatchCountBadge.innerText.includes('3 sản phẩm'));
});

test('77x42 format layout strictly mirrors 38x40 vertical structure with stretched width', () => {
    const printHtml = fs.readFileSync(path.join(__dirname, '..', 'js_module_print.html'), 'utf8');

    // 77x42 CSS contains exact mirrored classes with stretched width (77mm)
    assert.match(printHtml, /\.label-77x42\s*\{[^}]*width:\s*77mm;\s*height:\s*42mm;/);
    assert.match(printHtml, /\.pl-top-en-77/);
    assert.match(printHtml, /\.pl-sub-vn-77/);
    assert.match(printHtml, /\.pl-divider-77/);
    assert.match(printHtml, /\.pl-price-77/);
    assert.match(printHtml, /\.pl-footer-77/);
    assert.match(printHtml, /\.pl-left-col-77/);
    assert.match(printHtml, /\.pl-right-col-77/);
});

test('getAllAvailableProductsList includes localProductCache without seeding demo products', () => {
    const printHtml = fs.readFileSync(path.join(__dirname, '..', 'js_module_print.html'), 'utf8');
    const scripts = Array.from(printHtml.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi));
    const source = scripts[0][1];

    const context = {
        window: {
            localProductCache: [
                { i: 'TEST_SHEET_01', b: '893000001', e: 'Product 01 EN', v: 'San Pham 01 VN', pHN: 50000 }
            ]
        },
        document: { getElementById: () => null },
        console
    };
    const fn = new Function('window', 'document', 'console', source);
    fn(context.window, context.document, context.console);

    const list = context.window.getAllAvailableProductsList();
    const foundDemoProduct = list.find(p => (p.sku || p.code || p.id || p.i) === 'F132065');
    const foundLocal = list.find(p => (p.sku || p.code || p.id || p.i) === 'TEST_SHEET_01');
    assert.equal(foundDemoProduct, undefined, 'Demo products are not injected into the live catalog');
    assert.ok(foundLocal, 'localProductCache items are merged into catalog list');
});

test('addMultipleSkusToPrintBatch adds unknown custom SKU as a new product without error', () => {
    const printHtml = fs.readFileSync(path.join(__dirname, '..', 'js_module_print.html'), 'utf8');
    const scripts = Array.from(printHtml.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi));
    const source = scripts[0][1];

    const dom = {
        labelProductSearchInput: { value: '' },
        labelSearchResultsDropdown: { classList: { add: () => {}, remove: () => {} }, innerHTML: '' },
        labelBatchTableBody: { innerHTML: '' },
        labelBatchCountBadge: { innerText: '' },
        labelPrintMainBtnText: { innerText: '' },
        labelAccountPriceInfo: { innerHTML: '' },
        labelPreviewCard: { style: {}, innerHTML: '' },
        labelDimensionBadge: { innerText: '' },
        labelQuantity: { value: '1' }
    };

    const context = {
        window: {
            storeConfig: { priceRegion: 'HN', branch: 'RGSHN' }
        },
        document: {
            getElementById: (id) => dom[id] || null,
            body: { style: {} }
        },
        console
    };

    const fn = new Function('window', 'document', 'console', source);
    fn(context.window, context.document, context.console);

    // Adding an entirely new/unrecognized SKU e.g. "NEW_CUSTOM_SKU_99"
    context.window.addMultipleSkusToPrintBatch("NEW_CUSTOM_SKU_99");
    assert.ok(dom.labelBatchTableBody.innerHTML.includes('NEW_CUSTOM_SKU_99'), 'New custom SKU added to batch table');
    assert.ok(dom.labelBatchCountBadge.innerText.includes('1 sản phẩm'), 'Batch count incremented');
});

test('77x42 preview and renderSingleLabelHtml spread product name horizontally without artificial newlines', () => {
    const printHtml = fs.readFileSync(path.join(__dirname, '..', 'js_module_print.html'), 'utf8');
    const scripts = Array.from(printHtml.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi));
    const source = scripts[0][1];

    const previewCard = { style: {}, innerHTML: '' };
    const dom = {
        labelProductSearchInput: { value: '' },
        labelSearchResultsDropdown: { classList: { add: () => {}, remove: () => {} } },
        labelBatchTableBody: { innerHTML: '' },
        labelBatchCountBadge: { innerText: '' },
        labelPrintMainBtnText: { innerText: '' },
        labelAccountPriceInfo: { innerHTML: '' },
        labelPreviewCard: previewCard,
        labelDimensionBadge: { innerText: '' },
        labelQuantity: { value: '1' }
    };

    const context = {
        window: {
            storeConfig: { priceRegion: 'HN', branch: 'RGSHN' }
        },
        document: {
            getElementById: (id) => dom[id] || null,
            body: { style: {} }
        },
        console
    };

    const fn = new Function('window', 'document', 'console', source);
    fn(context.window, context.document, context.console);

    // Select 77x42 format
    context.window.selectPrintLabelType('77x42');

    // Load sample Mathieu label with newlines in string
    context.window.loadSampleMathieuLabel();

    // In 77x42, the title in preview should NOT contain <br> inside product name, but should be joined with space
    assert.ok(previewCard.innerHTML.includes('Mathieu Teisseire Syrup Grenadine 700Ml'), 'Name spreads out without cramped line breaks');
    assert.ok(previewCard.innerHTML.includes('Si Rô Grenadine Hiệu Teisseire Barman 70Cl'), 'Vietnamese name spreads out without cramped line breaks');

    // Test renderSingleLabelHtml for 77x42
    const html77 = context.window.renderSingleLabelHtml({
        nameEn: 'Line 1\nLine 2\nLine 3',
        nameVn: 'Dong 1\nDong 2',
        price: 100000,
        sku: 'SKU77'
    }, '77x42');
    assert.ok(html77.includes('Line 1 Line 2 Line 3'), 'Single label html spreads out nameEn');
    assert.ok(html77.includes('Dong 1 Dong 2'), 'Single label html spreads out nameVn');
    assert.ok(!html77.includes('Line 1<br>Line 2'), 'No cramped <br> inside 77x42 title');
});

test('price item font size is reduced and footers avoid overflow truncation in print tags and label styles', () => {
    const printHtml = fs.readFileSync(path.join(__dirname, '..', 'js_module_print.html'), 'utf8');

    // 1. In printTags (small & large): price font sizes reduced to 10.5pt and 15.5pt (was 13pt & 20pt)
    assert.match(printHtml, /\.s-price\s*\{[^}]*font-size:\s*10\.5pt/);
    assert.match(printHtml, /\.l-price\s*\{[^}]*font-size:\s*15\.5pt/);

    // 2. In printTags: footer has margin-top: auto and flex-shrink: 0 to ensure it is never cut off
    assert.match(printHtml, /\.s-footer\s*\{[^}]*margin-top:\s*auto;\s*flex-shrink:\s*0/);
    assert.match(printHtml, /\.l-footer\s*\{[^}]*margin-top:\s*auto;\s*flex-shrink:\s*0/);

    // 3. In printLabelModal (38x40 & 77x42 print styles): price font sizes reduced to 11.5pt and 16pt (was 15pt & 21pt)
    assert.match(printHtml, /\.pl-price-38\s*\{[^}]*font-size:\s*11\.5pt/);
    assert.match(printHtml, /\.pl-price-77\s*\{[^}]*font-size:\s*16pt/);

    // 4. In printLabelModal: footers have margin-top: auto and flex-shrink: 0
    assert.match(printHtml, /\.pl-footer-38\s*\{[^}]*margin-top:\s*auto;\s*flex-shrink:\s*0/);
    assert.match(printHtml, /\.pl-footer-77\s*\{[^}]*margin-top:\s*auto;\s*flex-shrink:\s*0/);
});

test('outer black border is removed by default and can be toggled', () => {
    const printHtml = fs.readFileSync(path.join(__dirname, '..', 'js_module_print.html'), 'utf8');
    const modalHtml = fs.readFileSync(path.join(__dirname, '..', 'modal_print.html'), 'utf8');

    // 1. printTags has border: none (removed black border)
    assert.match(printHtml, /\.tag-page\s*\{[^}]*border:\s*none;/);

    // 2. modal_print.html contains border toggle checkbox (default unchecked)
    assert.match(modalHtml, /id="labelPrintBorderToggle"/);
    assert.match(modalHtml, /i18n\.t\("pos\.print_modal\.border_toggle"\)/);
    const viSource = fs.readFileSync(path.join(__dirname, '..', 'i18n_vi.html'), 'utf8');
    const viDictionary = viSource.match(/<script type="application\/json" id="i18n-data-vi">([\s\S]*?)<\/script>/);
    assert.ok(viDictionary, 'Vietnamese translations should be available');
    const viTranslations = JSON.parse(viDictionary[1]);
    assert.match(viTranslations.pos.print_modal.border_toggle, /In viền đen biển tên/);
    assert.match(viTranslations.pos.print_modal.border_toggle, /Không viền đen/);

    // 3. executePrintLabelsNow defaults to border: none when toggle is unchecked
    assert.match(printHtml, /const\s+borderStyleValue\s*=\s*hasBorder\s*\?\s*'1px solid #000000'\s*:\s*'none'/);
});

test('custom size selection supports dimensions, presets and custom print layout', () => {
    const printHtml = fs.readFileSync(path.join(__dirname, '..', 'js_module_print.html'), 'utf8');
    const modalHtml = fs.readFileSync(path.join(__dirname, '..', 'modal_print.html'), 'utf8');

    // 1. modal_print.html contains custom tab, size inputs, and preset buttons
    assert.match(modalHtml, /id="labelTab_custom"/);
    assert.match(modalHtml, /id="labelCustomWidth"/);
    assert.match(modalHtml, /id="labelCustomHeight"/);
    assert.match(modalHtml, /setCustomLabelPreset\(50,\s*30\)/);
    assert.match(modalHtml, /setCustomLabelPreset\(60,\s*40\)/);
    assert.match(modalHtml, /setCustomLabelPreset\(70,\s*35\)/);

    // 2. js_module_print.html contains .label-custom styling and exports
    assert.match(printHtml, /\.label-custom\s*\{[^}]*width:\s*\$\{widthMm\}mm;\s*height:\s*\$\{heightMm\}mm;/);
    assert.match(printHtml, /\.pl-top-en-custom/);
    assert.match(printHtml, /\.pl-price-custom/);
    assert.match(printHtml, /\.pl-footer-custom/);
    assert.match(printHtml, /window\.setCustomLabelPreset\s*=\s*setCustomLabelPreset/);
    assert.match(printHtml, /window\.onCustomLabelDimensionChange\s*=\s*onCustomLabelDimensionChange/);

    // 3. tagModal has custom size option button
    assert.match(modalHtml, /openPrintLabelModal\(null,\s*'custom'\)/);
});

test('parsePageRangeString and print page range filtering properly selects specified pages', () => {
    const printHtml = fs.readFileSync(path.join(__dirname, '..', 'js_module_print.html'), 'utf8');
    const scripts = Array.from(printHtml.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi));
    const source = scripts[0][1];

    const context = { window: {}, document: { getElementById: () => null }, console };
    const fn = new Function('window', 'document', 'console', source);
    fn(context.window, context.document, context.console);

    const parse = context.window.parsePageRangeString;
    assert.ok(typeof parse === 'function', 'parsePageRangeString is exported');

    // Test specific page list with single numbers, ranges, whitespace
    assert.deepEqual(parse('1, 3, 5-7', 10), [1, 3, 5, 6, 7]);
    assert.deepEqual(parse('2, 4, 8-10', 10), [2, 4, 8, 9, 10]);
    assert.deepEqual(parse('5 - 2', 10), [2, 3, 4, 5], 'Handles reversed range gracefully');
    assert.deepEqual(parse('15, 20', 10), [], 'Ignores numbers beyond maxPages');
    assert.deepEqual(parse('', 10), [], 'Empty string yields empty array');

    // Check modal_print.html contains page range radio controls
    const modalHtml = fs.readFileSync(path.join(__dirname, '..', 'modal_print.html'), 'utf8');
    assert.match(modalHtml, /name="labelPageRangeMode"\s+value="all"/);
    assert.match(modalHtml, /name="labelPageRangeMode"\s+value="range"/);
    assert.match(modalHtml, /name="labelPageRangeMode"\s+value="specific"/);
    assert.match(modalHtml, /id="labelPageFrom"/);
    assert.match(modalHtml, /id="labelPageTo"/);
    assert.match(modalHtml, /id="labelSpecificPages"/);
    assert.match(modalHtml, /id="labelPrintRangeSummary"/);
});

test('zero-price product never jumps to 196.000 VNĐ in preview or printed HTML', () => {
    const printHtml = fs.readFileSync(path.join(__dirname, '..', 'js_module_print.html'), 'utf8');
    const scripts = Array.from(printHtml.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi));
    const source = scripts[0][1];

    const hiddenInputs = {
        labelNameEn: { value: '' },
        labelNameVn: { value: '' },
        labelPrice: { value: '' },
        labelSku: { value: '' },
        labelBarcode: { value: '' },
        labelUnit: { value: '' },
        labelDate: { value: '' },
        labelQuantity: { value: '1' }
    };
    const dom = {
        ...hiddenInputs,
        labelProductSearchInput: { value: '' },
        labelSearchResultsDropdown: { classList: { add: () => {}, remove: () => {} }, innerHTML: '' },
        labelBatchTableBody: { innerHTML: '' },
        labelBatchCountBadge: { innerText: '' },
        labelPrintMainBtnText: { innerText: '' },
        labelAccountPriceInfo: { innerHTML: '' },
        labelPreviewCard: { style: {}, innerHTML: '' },
        labelDimensionBadge: { innerText: '' }
    };

    const context = {
        window: {
            storeConfig: { priceRegion: 'HN', branch: 'RGSTBP' },
            localProductCache: [
                { i: 'F132065', b: '23132065', e: 'SH Baguette Mini (135g)', v: 'Bánh Mì Baguette Mini (135g)', u: 'PCS', t: 'VATIT8', pHN: 0, wHN: 0, pHCM: 196000 }
            ]
        },
        document: {
            getElementById: (id) => dom[id] || null,
            body: { style: {} }
        },
        console
    };

    const fn = new Function('window', 'document', 'console', source);
    fn(context.window, context.document, context.console);

    context.window.addMultipleSkusToPrintBatch('F132065');

    assert.ok(dom.labelBatchTableBody.innerHTML.includes('0 đ'), 'Batch table displays 0 đ for HN when pHN and wHN are 0');
    assert.ok(dom.labelPreviewCard.innerHTML.includes('0 VNĐ'), 'Live preview displays 0 VNĐ rather than falling back to 196.000 VNĐ');
    assert.ok(!dom.labelPreviewCard.innerHTML.includes('196.000 VNĐ'), 'Live preview must not jump to 196.000 VNĐ');

    const singleHtml = context.window.renderSingleLabelHtml({
        sku: 'F132065',
        barcode: '23132065',
        nameEn: 'SH Baguette Mini (135g)',
        nameVn: 'Bánh Mì Baguette Mini (135g)',
        unit: 'PCS',
        price: 0
    }, '38x40');
    assert.ok(singleHtml.includes('0 VNĐ'), 'Printed HTML preserves 0 VNĐ');
    assert.ok(!singleHtml.includes('196.000 VNĐ'), 'Printed HTML must not jump to 196.000 VNĐ');
});

test('parseLabelPriceNumber, ex-VAT fallback, and refreshPrintLabelBatchPrices work accurately', () => {
    const printHtml = fs.readFileSync(path.join(__dirname, '..', 'js_module_print.html'), 'utf8');
    const modalHtml = fs.readFileSync(path.join(__dirname, '..', 'modal_print.html'), 'utf8');
    assert.match(modalHtml, /syncPrintLabelMasterData\(\)/);

    const scripts = Array.from(printHtml.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi));
    const source = scripts[0][1];

    const dom = {
        labelNameEn: { value: '' },
        labelNameVn: { value: '' },
        labelPrice: { value: '' },
        labelSku: { value: '' },
        labelBarcode: { value: '' },
        labelUnit: { value: '' },
        labelDate: { value: '' },
        labelQuantity: { value: '1' },
        labelProductSearchInput: { value: '' },
        labelSearchResultsDropdown: { classList: { add: () => {}, remove: () => {} }, innerHTML: '' },
        labelBatchTableBody: { innerHTML: '' },
        labelBatchCountBadge: { innerText: '' },
        labelPrintMainBtnText: { innerText: '' },
        labelAccountPriceInfo: { innerHTML: '' },
        labelPreviewCard: { style: {}, innerHTML: '' },
        labelDimensionBadge: { innerText: '' }
    };

    const listeners = {};
    const context = {
        window: {
            storeConfig: { priceRegion: 'HN', storeCode: 'RGSTBP' },
            localProductCache: [
                { i: 'F132065', b: '23132065', e: 'SH Baguette Mini (135g)', v: 'Bánh Mì Baguette Mini (135g)', u: 'PCS', t: 'VATIT8', pHN: 25000, wHN: 23148, pHCM: 28000 }
            ],
            addEventListener: (name, cb) => { listeners[name] = cb; }
        },
        document: {
            getElementById: (id) => dom[id] || null,
            body: { style: {} }
        },
        console
    };

    const fn = new Function('window', 'document', 'console', source);
    fn(context.window, context.document, context.console);

    // 1. String formatting parsing ("196.000" -> 196000, not 196)
    assert.equal(context.window.parseLabelPriceNumber('196.000 VNĐ'), 196000);
    assert.equal(context.window.parseLabelPriceNumber('1,250,000'), 1250000);
    assert.equal(context.window.parseLabelPriceNumber('0'), 0);
    assert.equal(context.window.resolveProductPriceByAccount({ pHN: '196.000', pHCM: '200.000' }), 196000);

    // 2. Ex-VAT fallback + VAT when pHN is 0 and wHN > 0
    assert.equal(context.window.resolveProductPriceByAccount({ pHN: 0, wHN: 100000, t: 'VATIT8', pHCM: 200000 }), 108000);

    // 3. Refresh batch item price when localProductCache is updated from Query result
    context.window.addMultipleSkusToPrintBatch('F132065');
    assert.ok(dom.labelPreviewCard.innerHTML.includes('25.000 VNĐ'));

    context.window.localProductCache[0].pHN = 32000;
    assert.equal(typeof listeners['quickapp:masterdata-updated'], 'function');
    listeners['quickapp:masterdata-updated']();
    assert.ok(dom.labelBatchTableBody.innerHTML.includes('32.000 đ'));
    assert.ok(dom.labelPreviewCard.innerHTML.includes('32.000 VNĐ'));
});


