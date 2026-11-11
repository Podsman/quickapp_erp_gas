const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const printSource = fs.readFileSync(path.join(__dirname, '..', 'js_module_print.html'), 'utf8');
const headerFunction = printSource.match(/function buildQuotationHeader\([\s\S]*?\n\}/);
assert.ok(headerFunction, 'shared quotation header formatter must exist');
const buildQuotationHeader = new Function(`${headerFunction[0]}\nreturn buildQuotationHeader;`)();

test('shared quotation header uses account address and the same configured company details', () => {
    const header = buildQuotationHeader(
        '  Nguyễn Văn An ',
        ' 0900 123 456 ',
        ' an@example.com ',
        '18 Hai Bà Trưng, Hà Nội',
        {
            companyName: 'Công ty ABC',
            branchName: 'Branch fallback',
            address: 'VAT address',
            hotline: '0900 000 000',
            mst: '0123456789',
            footerText: 'Valid for seven days'
        },
        { code: 'RGSHN', name: 'Hà Nội', hotline: '' },
        new Date(2026, 10, 11)
    );

    assert.deepEqual(header, {
        customerName: 'Nguyễn Văn An',
        phone: '0900 123 456',
        email: 'an@example.com',
        date: '11/11/2026',
        companyName: 'Công ty ABC',
        branchName: 'RGSHN - Hà Nội',
        address: '18 Hai Bà Trưng, Hà Nội',
        hotline: '0900 000 000',
        mst: '0123456789',
        footerText: 'Valid for seven days'
    });
});

test('shared quotation header defaults the customer and normalizes optional contact fields', () => {
    const header = buildQuotationHeader('', ' ', null, 'Store address', {}, null, new Date(2026, 10, 11));

    assert.equal(header.customerName, 'Khách lẻ');
    assert.equal(header.phone, '');
    assert.equal(header.email, '');
    assert.equal(header.address, 'Store address');
});

test('Excel and PDF use matching customer/store information without member data', () => {
    const excelSource = printSource.slice(
        printSource.indexOf('async function downloadExcel()'),
        printSource.indexOf('// --- PHẦN 2:')
    );
    const pdfSource = printSource.slice(
        printSource.indexOf('function renderA4Page('),
        printSource.indexOf('// --- PHẦN 3:')
    );

    for (const rendererSource of [excelSource, pdfSource]) {
        assert.match(rendererSource, /buildQuotationHeader\(/);
        assert.match(rendererSource, /quotationHeader\.date/);
        assert.match(rendererSource, /quotationHeader\.customerName/);
        assert.match(rendererSource, /quotationHeader\.address/);
        assert.match(rendererSource, /quotationHeader\.hotline/);
        assert.match(rendererSource, /quotationHeader\.mst/);
        assert.doesNotMatch(rendererSource, /Member:/);
    }

    assert.match(excelSource, /quotationHeader\.phone \? `SĐT:/);
    assert.match(excelSource, /quotationHeader\.email \? `Email:/);
    assert.match(pdfSource, /quotationHeader\.phone \? `<div><b>SĐT:/);
    assert.match(pdfSource, /quotationHeader\.email \? `<div><b>Email:/);
});

test('quotation exports use Vietnamese-capable fonts and print without browser margin headers', () => {
    const excelSource = printSource.slice(
        printSource.indexOf('async function downloadExcel()'),
        printSource.indexOf('// --- PHẦN 2:')
    );
    const pdfSource = printSource.slice(
        printSource.indexOf('function renderA4Page('),
        printSource.indexOf('// --- PHẦN 3:')
    );

    assert.match(excelSource, /name: 'Arial'/);
    assert.match(excelSource, /orientation: 'landscape'/);
    assert.match(excelSource, /fitToWidth: 1/);
    assert.match(pdfSource, /@page \{ size: A4 landscape; margin: 0; \}/);
    assert.match(pdfSource, /font-family: Arial, Tahoma, sans-serif/);
    assert.match(pdfSource, /padding: 10mm/);
});
