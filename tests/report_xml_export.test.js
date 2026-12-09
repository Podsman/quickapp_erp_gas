const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const zlib = require('node:zlib');

const root = path.join(__dirname, '..');
const reportsHtml = fs.readFileSync(path.join(root, 'js_module_reports.html'), 'utf8');
const script = reportsHtml.match(/<script>([\s\S]*?)<\/script>/)[1];
const start = script.indexOf('function exportVatXmlFile()');
const end = script.indexOf('// --- 14. BẢNG KÊ HÓA ĐƠN', start);
assert.ok(start >= 0 && end > start, 'VAT XML export function should be present');
const exportFunction = script.slice(start, end);

test('VAT XML export avoids Apps Script template delimiters and preserves the XML declaration', async () => {
    assert.doesNotMatch(exportFunction, /<\?xml/);
    const { build } = require(path.join(root, 'scripts', 'build_gas.cjs'));
    await build();
    const packedReports = fs.readFileSync(path.join(root, 'dist-gas', 'js_module_reports.html'), 'utf8');
    const packedMatch = packedReports.match(/^<script type="application\/json">(\{"gz1":"[A-Za-z0-9+/=]+"\})<\/script>$/);
    assert.ok(packedMatch, 'Expected js_module_reports.html to be gzip-packed for deployment');
    const builtReports = zlib.gunzipSync(Buffer.from(JSON.parse(packedMatch[1]).gz1, 'base64')).toString('utf8');
    const builtScript = builtReports.match(/<script\b[^>]*>([\s\S]*?)<\/script>/i)[1];
    assert.doesNotMatch(builtScript, /<\?xml/);
    assert.doesNotThrow(() => new Function(builtScript));

    let exportedXml = '';
    let downloadedFile = '';
    let clickCount = 0;
    const link = {
        click() { clickCount++; },
        set download(value) { downloadedFile = value; }
    };
    const readyDeclaration = {
        meta: {
            completeness: 'READY',
            taxCode: '0101234567',
            taxPayerName: 'Cong ty Test & Co'
        },
        summary: {
            taxCreditBroughtForward: 0,
            totalPurchase: 1000,
            totalTaxInput: 80,
            deductibleTaxInput: 80,
            rev8: 800,
            tax8: 64,
            totalRevenue: 800,
            totalTaxOutput: 64,
            taxPayable: 0
        }
    };
    const context = vm.createContext({
        document: {
            getElementById(id) {
                return id === 'vatYearFilter' ? { value: '2026' } : { value: 'Q3' };
            },
            createElement() { return link; }
        },
        reportYearFilterValue: id => documentStub(id),
        Blob: class {
            constructor(parts) { exportedXml = parts[0]; }
        },
        URL: { createObjectURL() { return 'blob:test'; } },
        showToast() {},
        currentVatDeclarationData: {
            meta: { completeness: 'INCOMPLETE', taxCode: '0101234567', taxPayerName: 'Cong ty Test & Co' },
            summary: readyDeclaration.summary
        }
    });
    function documentStub(id) {
        return id === 'vatYearFilter' ? '2026' : 'Q3';
    }

    vm.runInContext(`${exportFunction}\nexportVatXmlFile();`, context);
    assert.equal(clickCount, 0, 'INCOMPLETE VAT declaration must not trigger XML export');

    context.currentVatDeclarationData = readyDeclaration;
    vm.runInContext('exportVatXmlFile();', context);
    assert.equal(clickCount, 1);
    assert.ok(exportedXml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n'));
    assert.ok(exportedXml.includes('<MST>0101234567</MST>'));
    assert.ok(exportedXml.includes('<TenNNT>Cong ty Test &amp; Co</TenNNT>'));
    assert.equal(downloadedFile, 'ToKhai_01GTGT_Q3_2026.xml');
});
