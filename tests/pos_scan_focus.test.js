const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const acorn = require('acorn');

const root = path.join(__dirname, '..');
const posView = fs.readFileSync(path.join(root, 'view_pos.html'), 'utf8');
const mobileLayout = fs.readFileSync(path.join(root, 'layout_mobile.html'), 'utf8');
const retailView = fs.readFileSync(path.join(root, 'view_retail_pos.html'), 'utf8');
const posScripts = [...fs.readFileSync(path.join(root, 'js_module_pos.html'), 'utf8').matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map((match) => match[1]);
const retailScripts = [...fs.readFileSync(path.join(root, 'js_module_retail_pos.html'), 'utf8').matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map((match) => match[1]);
const posScript = posScripts.find((script) => script.includes('function handleBatchScan'));
const retailScript = retailScripts.find((script) => script.includes('window.handleRposSearch'));

function getFunctionSource(script, name) {
    const ast = acorn.parse(script, { ecmaVersion: 'latest', sourceType: 'script' });
    let node = null;
    const visit = (item) => {
        if (!item || typeof item !== 'object' || node) return;
        if (item.type === 'FunctionDeclaration' && item.id.name === name) {
            node = item;
            return;
        }
        for (const value of Object.values(item)) {
            if (Array.isArray(value)) value.forEach(visit);
            else if (value && typeof value === 'object') visit(value);
        }
    };
    visit(ast);
    assert.ok(node, `${name} must be declared`);
    return script.slice(node.start, node.end);
}

function makeSearchInput() {
    return {
        disabled: false,
        focused: false,
        focusOptions: null,
        getClientRects() { return [{}]; },
        focus(options) {
            this.focused = true;
            this.focusOptions = options;
        }
    };
}

test('quote camera scan overlay is available outside the desktop-only workspace', () => {
    const workspaceEnd = posView.indexOf('<!-- Scanner overlay stays outside the desktop workspace');
    const scannerOverlay = posView.indexOf('<div id="scanner-container"', workspaceEnd);
    assert.ok(workspaceEnd > posView.indexOf('<div id="posMainWorkspace"'));
    assert.ok(scannerOverlay > workspaceEnd);
    assert.match(posView, /startScanner\('barcodeInput'\)/);
    assert.match(mobileLayout, /startScanner\('mobPosInlineSearch'\)/);
    assert.match(mobileLayout, /id="mobPosInlineSearch"[\s\S]*?<button[^>]*class="mob-pos-scan-btn"[\s\S]*?<i class="fa-solid fa-camera"><\/i>/);
});

test('manual quote scans pass their input and restore focus after adding items', () => {
    const coreScript = fs.readFileSync(path.join(root, 'js_core.html'), 'utf8');
    assert.match(coreScript, /handleBatchScan\(val, inputElement\)/);
    assert.match(posScript, /function handleBatchScan\(inputString, scanInput\)/);
    assert.match(posScript, /if \(successCount > 0\) focusPosScanInput\(scanInput\)/);

    const input = makeSearchInput();
    const script = getFunctionSource(posScript, 'focusPosScanInput');
    const context = {
        document: { getElementById: () => null },
        window: {},
        scanInput: input
    };
    vm.runInNewContext(`let lastPosScanInput = null;\n${script}\nfocusPosScanInput(scanInput);`, context);
    assert.equal(input.focused, true);
    assert.equal(input.focusOptions.preventScroll, true);
});

test('quote focus stays in the weight dialog until it closes', () => {
    const input = makeSearchInput();
    const weightModal = {
        style: { display: 'flex' },
        classList: { contains: () => false }
    };
    const script = getFunctionSource(posScript, 'focusPosScanInput');
    const context = {
        document: { getElementById: (id) => id === 'weightQtyModal' ? weightModal : null },
        window: {},
        scanInput: input
    };
    vm.runInNewContext(`let lastPosScanInput = null;\n${script}\nfocusPosScanInput(scanInput);`, context);
    assert.equal(input.focused, false);
});

test('camera results are routed to the selected quote or retail POS handler', () => {
    const processScan = getFunctionSource(posScript, 'processScannerResult');
    const quoteInput = makeSearchInput();
    const quoteCalls = [];
    const quoteContext = {
        document: { getElementById: () => quoteInput },
        window: {},
        handleBatchScan: (...args) => quoteCalls.push(args),
        focusPosScanInput: (input) => { input.focused = true; },
        setTimeout: (callback) => callback()
    };
    vm.runInNewContext(`${processScan}\nprocessScannerResult('SKU-1', 'mobPosInlineSearch', 'quote');`, quoteContext);
    assert.equal(quoteCalls[0][0], 'SKU-1');
    assert.equal(quoteCalls[0][1], quoteInput);
    assert.equal(quoteInput.focused, true);

    const retailInput = makeSearchInput();
    const retailCalls = [];
    const retailContext = {
        document: { getElementById: () => retailInput },
        window: {
            handleRposSearch: (...args) => retailCalls.push(args),
            focusRposSearchInput: (input) => { input.focused = true; }
        },
        setTimeout: (callback) => callback(),
        showToast() {}
    };
    vm.runInNewContext(`${processScan}\nprocessScannerResult('12345678', 'rposMobSearchInput', 'retail');`, retailContext);
    assert.deepEqual(retailCalls[0], ['12345678', true, retailInput]);
    assert.equal(retailInput.focused, true);
});

test('retail POS Enter handlers preserve the source scan field and focus it after a scan', () => {
    assert.match(retailView, /handleRposSearch\(this\.value, false, this\)/);
    assert.match(retailView, /startScanner\('rposMobSearchInput', 'retail'\)/);
    assert.match(retailScript, /window\.handleRposSearch = function\(query, isHardwareScanner, scanInput\)/);
    assert.match(retailScript, /clearRposSearchInputs\(scanInput\)/);

    const input = makeSearchInput();
    const script = getFunctionSource(retailScript, 'focusRposSearchInput');
    const context = {
        document: { getElementById: () => null },
        window: {},
        scanInput: input
    };
    const focused = vm.runInNewContext(`let lastRposScanInput = null;\n${script}\nfocusRposSearchInput(scanInput);`, context);
    assert.equal(focused, true);
    assert.equal(input.focused, true);
});

test('quote product-name column can expand while the table remains horizontally scrollable', () => {
    const tableStart = posView.indexOf('<table class="w-full border-collapse text-left text-xs sheet-table"');
    const tableEnd = posView.indexOf('</table>', tableStart);
    const table = posView.slice(tableStart, tableEnd);
    assert.match(table, /table-layout: fixed; min-width: 1368px/);
    assert.match(table, /<col style="width: 144px;">\s*<col>\s*<col style="width: 64px;">/);
    assert.match(posView, /flex-grow overflow-auto border border-slate-200 rounded-xl/);
    assert.match(posScript, /pos-quote-product-name-cell/);
});
