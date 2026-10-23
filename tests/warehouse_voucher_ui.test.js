const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

test('warehouse client script parses and exposes only the active voucher sequence helper', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'js_module_warehouse.html'), 'utf8');
    const scripts = Array.from(html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi));

    assert.equal(scripts.length, 1);
    const source = scripts[0][1];
    assert.doesNotThrow(() => new Function(source));
    assert.match(source, /function getNextVoucherSequence\(mode\)/);
    assert.match(source, /window\.getNextVoucherSequence\s*=\s*getNextVoucherSequence\s*;/);
    assert.doesNotMatch(source, /window\.incrementVoucherSequence\s*=\s*incrementVoucherSequence\s*;/);
});
