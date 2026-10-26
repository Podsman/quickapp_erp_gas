const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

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
