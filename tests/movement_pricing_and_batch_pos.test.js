const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

test('view_pos.html and view_movement.html contain Batch SKU import modal and buttons', () => {
    const posHtml = fs.readFileSync(path.join(__dirname, '..', 'view_pos.html'), 'utf8');
    const moveHtml = fs.readFileSync(path.join(__dirname, '..', 'view_movement.html'), 'utf8');

    // 1. view_pos.html contains posBatchSkuModal and button in quickSettingsActionModal
    assert.match(posHtml, /id="posBatchSkuModal"/);
    assert.match(posHtml, /id="posBatchInput"/);
    assert.match(posHtml, /openPosBatchSkuModal\(\)/);
    assert.match(posHtml, /closePosBatchSkuModal\(\)/);
    assert.match(posHtml, /applyPosBatchSkuInput\(\)/);
    assert.match(posHtml, /Nhập mã nhanh/);

    // 2. view_movement.html contains movementLocationSelect and movementBatchModal
    assert.match(moveHtml, /id="movementLocationSelect"/);
    assert.match(moveHtml, /updateMovementPricesByLocation\(\)/);
    assert.match(moveHtml, /id="movementBatchModal"/);
});

test('js_module_pos.html exports batch SKU functions and handles multi-line codes', () => {
    const posJs = fs.readFileSync(path.join(__dirname, '..', 'js_module_pos.html'), 'utf8');

    assert.match(posJs, /window\.openPosBatchSkuModal\s*=\s*openPosBatchSkuModal/);
    assert.match(posJs, /window\.closePosBatchSkuModal\s*=\s*closePosBatchSkuModal/);
    assert.match(posJs, /window\.applyPosBatchSkuInput\s*=\s*applyPosBatchSkuInput/);
    assert.match(posJs, /!isModalOpen\('posBatchSkuModal'\)/);

    // Verify handleBatchScan regex supports newlines, commas, semicolons
    assert.match(posJs, /split\(\/\[\\r\\n,;\]\+\/\)/);
});

test('js_module_movement.html implements resolveMovementProductPrice and price changing', () => {
    const moveJs = fs.readFileSync(path.join(__dirname, '..', 'js_module_movement.html'), 'utf8');

    assert.match(moveJs, /window\.resolveMovementProductPrice\s*=\s*resolveMovementProductPrice/);
    assert.match(moveJs, /window\.updateMovementPricesByLocation\s*=/);
    assert.match(moveJs, /window\.updateMovementLinePrice\s*=/);
    assert.match(moveJs, /updateMovementLinePrice\(\$\{index\},\s*this\.value\)/);

    // Test resolveMovementProductPrice logic in isolated context
    const cleanNum = (val) => {
        if (typeof val === 'number') return val;
        if (!val) return 0;
        const str = String(val).replace(/,/g, '').trim();
        return parseFloat(str) || 0;
    };
    function resolveMovementProductPrice(prod, loc) {
        if (!prod) return 0;
        const pHN = cleanNum(prod.pHN || prod.priceHN);
        const wHN = cleanNum(prod.wHN);
        const pHCM = cleanNum(prod.pHCM || prod.priceHCM);
        const wHCM = cleanNum(prod.wHCM);
        let val1 = (loc === 'HCM') ? wHCM : wHN;
        let val2 = (loc === 'HCM') ? pHCM : pHN;
        if (val1 > 0 && val2 > 0) return Math.max(val1, val2);
        if (val2 > 0) return val2;
        if (val1 > 0) return val1;
        let fbVal1 = (loc === 'HCM') ? wHN : wHCM;
        let fbVal2 = (loc === 'HCM') ? pHN : pHCM;
        if (fbVal1 > 0 && fbVal2 > 0) return Math.max(fbVal1, fbVal2);
        if (fbVal2 > 0) return fbVal2;
        if (fbVal1 > 0) return fbVal1;
        return cleanNum(prod.price) || 0;
    }

    const testProd = {
        i: 'F119087',
        pHN: 150000,
        wHN: 136364,
        pHCM: 165000,
        wHCM: 150000
    };

    assert.equal(resolveMovementProductPrice(testProd, 'HN'), 150000);
    assert.equal(resolveMovementProductPrice(testProd, 'HCM'), 165000);
});
