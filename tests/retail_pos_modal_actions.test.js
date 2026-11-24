const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');

test('Retail POS note and voucher actions open their centered ERP dialogs instead of browser prompts', () => {
    const script = fs.readFileSync(path.join(root, 'js_module_retail_pos.html'), 'utf8');
    const view = fs.readFileSync(path.join(root, 'view_retail_pos.html'), 'utf8');
    const styles = fs.readFileSync(path.join(root, 'css_retail_pos.html'), 'utf8');
    const managerAction = script.match(/function executeManagerAction\(actionType\) \{([\s\S]*?)\n    \}/);

    assert.ok(managerAction, 'Retail POS manager action handler should exist');
    assert.match(managerAction[1], /case 'note':\s*window\.rposAddNote\(\);/);
    assert.match(managerAction[1], /case 'apply_voucher':\s*window\.rposApplyVoucherCoupon\(\);/);
    assert.doesNotMatch(managerAction[1], /prompt\(/);
    assert.match(view, /id="rposOrderNoteModal" class="rpos-modal-overlay"/);
    assert.match(view, /id="rposVoucherModal" class="rpos-modal-overlay"/);
    assert.match(styles, /\.rpos-modal-overlay,[\s\S]*?align-items:\s*center;[\s\S]*?justify-content:\s*center;/);
});

test('Retail POS topbar and K80 receipt sync company logo with system branding configuration', () => {
    const view = fs.readFileSync(path.join(root, 'view_retail_pos.html'), 'utf8');
    const script = fs.readFileSync(path.join(root, 'js_module_retail_pos.html'), 'utf8');
    const authScript = fs.readFileSync(path.join(root, 'js_module_auth.html'), 'utf8');

    assert.match(view, /id="rposBrandLogoBtn"[\s\S]*?toggleRposRibbonRail\(\)/);
    assert.match(view, /<img\s+id="rposTopbarBrandLogo"[\s\S]*?class="[^"]*js-app-brand-logo[^"]*"[\s\S]*?src="assets\/podsman-logo\.svg"/);
    assert.doesNotMatch(view, /viewBox="0 0 160 161"|#DDC89B/i);
    assert.doesNotMatch(view, /Gourmet/i);

    assert.match(script, /function syncRposBrandingUI\(/);
    assert.match(script, /initRetailPosWorkspace\(\)[\s\S]*?syncRposBrandingUI\(\)/);
    assert.match(script, /rposRenderK80ThermalBill[\s\S]*?getAppBrandProfile\(\)[\s\S]*?rpos-k80-brand-logo/);
    assert.match(authScript, /function applyAppBranding[\s\S]*?window\.syncRposBrandingUI\(profile\)/);
});
