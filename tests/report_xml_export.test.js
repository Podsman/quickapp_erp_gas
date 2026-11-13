const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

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
    const builtReports = fs.readFileSync(path.join(root, 'dist-gas', 'js_module_reports.html'), 'utf8');
    const builtScript = builtReports.match(/<script\b[^>]*>([\s\S]*?)<\/script>/i)[1];
    assert.doesNotMatch(builtScript, /<\?xml/);
    assert.doesNotThrow(() => new Function(builtScript));

    let exportedXml = '';
    let downloadedFile = '';
    const link = {
        click() {},
        set download(value) { downloadedFile = value; }
    };
    const context = vm.createContext({
        document: {
            getElementById(id) {
                return id === 'vatYearFilter' ? { value: '2026' } : { value: 'Q3' };
            },
            createElement() { return link; }
        },
        Blob: class {
            constructor(parts) { exportedXml = parts[0]; }
        },
        URL: { createObjectURL() { return 'blob:test'; } },
        currentVatDeclarationData: { summary: { rev8: 800, tax8: 64 } }
    });

    vm.runInContext(`${exportFunction}\nexportVatXmlFile();`, context);
    assert.ok(exportedXml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n'));
    assert.equal(downloadedFile, 'ToKhai_01GTGT_Q3_2026.xml');
});
