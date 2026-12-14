const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const printSource = fs.readFileSync(path.join(__dirname, '..', 'js_module_print.html'), 'utf8');
const headerFunction = printSource.match(/function buildQuotationHeader\([\s\S]*?\n\}/);
assert.ok(headerFunction, 'shared quotation header formatter must exist');
const buildQuotationHeader = new Function(`${headerFunction[0]}\nreturn buildQuotationHeader;`)();

const amountFunction = printSource.match(/function quotationAmounts\([\s\S]*?\n\}/)[0];
const quotationAmounts = new Function(`${amountFunction}\nreturn quotationAmounts;`)();

test('quotation footer applies a voucher once after line discounts across VAT rates', () => {
    const items = [
        { quantity: 2, priceNoVat: 100000, priceWithVat: 108000, lineDiscount: 50 },
        { quantity: 1, priceNoVat: 200000, priceWithVat: 220000 }
    ];
    const footer = voucher => quotationAmounts({ items, voucher });
    const amounts = voucher => footer(voucher).rows.map(row => row.amount);
    assert.deepEqual(amounts(null), [300000, 28000, 328000]);
    assert.deepEqual(amounts({ type: 'PERCENT', value: 10 }), [328000, -32800, 270000, 25200, 295200]);
    assert.equal(footer({ type: 'PERCENT', value: 10 }).rows[1].label, 'Chiết khấu (10%)');
    assert.deepEqual(amounts({ type: 'FIXED', value: 16400 }), [328000, -16400, 285000, 26600, 311600]);
    assert.deepEqual(amounts({ type: 'FIXED', value: 500000 }), [328000, -328000, 0, 0, 0]);
    assert.equal(quotationAmounts({ items, discount: 10 }).total, 295200);
});

test('quotation footer reconciles fractional prices in the print currency', () => {
    const session = { items: [{ quantity: 1, priceWithVat: 10.75, vatRate: 0.08 }], discount: 10 };
    assert.deepEqual(quotationAmounts(session, 2).rows.slice(-3).map(row => row.amount), [8.96, 0.72, 9.68]);
});

test('shared quotation header prefers the configured store details', () => {
    const header = buildQuotationHeader(
        '  Nguyễn Văn An ',
        ' 0900 123 456 ',
        ' an@example.com ',
        '18 Hai Bà Trưng, Hà Nội',
        {
            companyName: 'Công ty ABC',
            branchName: 'Branch fallback',
            address: 'Configured store address',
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
        branchName: 'Branch fallback',
        address: 'Configured store address',
        slogan: '',
        logo: '',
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

test('both quotation formats use the active brand logo and configured print slogan', () => {
    const app = {
        getAppBrandProfile: () => ({ rawLogoUrl: 'data:image/png;base64,YWJj' }),
        systemConfig: { printSlogan: '  Chất lượng mỗi ngày  ', companyName: 'VAT-only company' }
    };
    const format = new Function('window', `${headerFunction[0]}\nreturn buildQuotationHeader;`)(app);
    const header = format('Khách lẻ', '', '', 'Account address', { companyName: 'Store company' });
    assert.equal(header.logo, app.getAppBrandProfile().rawLogoUrl);
    assert.equal(header.slogan, 'Chất lượng mỗi ngày');
    assert.equal(header.companyName, 'Store company');
    assert.equal(header.address, 'Account address');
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
    assert.match(excelSource, /fitToPage: false/);
    assert.match(excelSource, /scale: 100/);
    assert.match(pdfSource, /@page \{ size: A4 landscape; margin: 0; \}/);
    assert.match(pdfSource, /font-family: Arial, Tahoma, sans-serif/);
    assert.match(pdfSource, /padding: 10mm/);
});
