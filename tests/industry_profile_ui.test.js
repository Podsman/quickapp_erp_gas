const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '..');

test('fullscreen ERP modals and voucher list views enforce crisp #f8fafc canvas in light mode and dark #0f172a in dark mode', () => {
    const cssComponents = fs.readFileSync(path.join(root, 'css_components.html'), 'utf8');
    const modalWarehouse = fs.readFileSync(path.join(root, 'modal_warehouse.html'), 'utf8');
    const modalPurchase = fs.readFileSync(path.join(root, 'modal_purchase.html'), 'utf8');

    // Should no longer apply dark translucent rgba(15, 23, 42, 0.45) to all fullscreen modals
    assert.equal(
        /\.warehouse-erp-modal[\s\S]{0,600}background:\s*rgba\(15,\s*23,\s*42,\s*0\.45\)/.test(cssComponents),
        false
    );
    assert.match(cssComponents, /#warehouseVoucherListView,\s*#purchaseVoucherListView\s*\{[\s\S]*background:\s*#f8fafc\s*!important;[\s\S]*padding:\s*24px 32px\s*!important;/);
    // Must not force display:block or display:flex on list views because they start with display:none
    const listViewCssBlock = cssComponents.match(/#warehouseVoucherListView,\s*#purchaseVoucherListView\s*\{([^}]*)\}/);
    assert.ok(listViewCssBlock && !/display\s*:/i.test(listViewCssBlock[1]));
    // Dark mode still applies dark background explicitly
    assert.match(cssComponents, /body:not\(\.light-mode\) #warehouseVoucherListView,\s*body:not\(\.light-mode\) #purchaseVoucherListView,\s*body:not\(\.light-mode\) #timelineModal\s*\{[\s\S]*background:\s*#0f172a\s*!important;/);

    assert.ok(modalWarehouse.includes('id="warehouseVoucherListView"') && modalWarehouse.includes('background-color: #f8fafc;'));
    assert.ok(modalPurchase.includes('id="purchaseVoucherListView"') && modalPurchase.includes('background-color: #f8fafc;'));
});

test('Settings & Dashboard Hub include business industry configuration and Detention/Retail POS selectors', () => {
    const modalSettings = fs.readFileSync(path.join(root, 'modal_settings.html'), 'utf8');
    const jsSettings = fs.readFileSync(path.join(root, 'js_module_settings.html'), 'utf8');
    const hubView = fs.readFileSync(path.join(root, 'view_dashboard_hub.html'), 'utf8');

    assert.ok(modalSettings.includes('id="cfgBusinessIndustry"'));
    assert.ok(modalSettings.includes('id="cfgBusinessIndustryPreview"'));
    assert.ok(jsSettings.includes('onChangeBusinessIndustrySetting'));
    assert.ok(hubView.includes('id="hubMiniCardDetention"'));
    assert.ok(hubView.includes('id="hubTabPos2"'));
});

test('ERP_INDUSTRY_PROFILES filters Festive Warehouse, Lounge & Bakery, ATTP, HSD, and Detention per business industry', () => {
    const jsAuth = fs.readFileSync(path.join(root, 'js_module_auth.html'), 'utf8');
    const startIdx = jsAuth.indexOf('const XPODS_COMPANY_PROFILE_STORAGE_KEY');
    const endIdx = jsAuth.indexOf('function isDesktopLoginDrawerOpen()');
    assert.ok(startIdx > 0 && endIdx > startIdx, 'Industry profile helpers block should exist in js_module_auth.html');

    const snippet = jsAuth.slice(startIdx, endIdx)
        .replace(/const XPODS_COMPANY_PROFILE_STORAGE_KEY[\s\S]*?const ERP_INDUSTRY_PROFILES/, 'const ERP_INDUSTRY_PROFILES')
        .replace(/window\.applyIndustryModuleVisibility\s*=\s*applyIndustryModuleVisibility;[\s\S]*$/, 'window.applyIndustryModuleVisibility = applyIndustryModuleVisibility;');

    const storage = new Map();
    const elements = {
        hubMiniCardDetention: { style: { display: '' } },
        hubTabPos2: { style: { display: '' } },
        hubWidgetCard_lounge_hero: { style: { display: '' } },
        hubWidgetCard_festive_warehouse: { style: { display: '' } }
    };

    const windowObj = {};
    const ctx = {
        window: windowObj,
        XPODS_BUSINESS_INDUSTRY_STORAGE_KEY: 'xpods_business_industry',
        XPODS_DEFAULT_BUSINESS_INDUSTRY: 'all_erp_dynamic',
        currentActiveHubModule: 'overview',
        localStorage: {
            getItem(k) { return storage.has(k) ? storage.get(k) : null; },
            setItem(k, v) { storage.set(k, String(v)); }
        },
        document: {
            getElementById(id) { return elements[id] || null; }
        },
        getAppCompanyProfile() { return {}; },
        saveAppCompanyProfile() {},
        renderCustomizedDashboardWidgets() {},
        renderSubModulesGrid() {}
    };
    vm.createContext(ctx);
    vm.runInContext(snippet, ctx);

    // 1. Default all_erp_dynamic shows everything
    assert.equal(windowObj.getAppBusinessIndustry(), 'all_erp_dynamic');
    assert.equal(windowObj.isWidgetAllowedForIndustry('festive_warehouse', 'all_erp_dynamic'), true);
    assert.equal(windowObj.isWidgetAllowedForIndustry('lounge_hero', 'all_erp_dynamic'), true);
    assert.equal(windowObj.isSubmoduleAllowedForIndustry('inventory', 'food_safety', 'all_erp_dynamic'), true);
    assert.equal(windowObj.isSubmoduleAllowedForIndustry('inventory', 'stock_expiry', 'all_erp_dynamic'), true);
    assert.equal(windowObj.isHubElementAllowedForIndustry('detention_card', 'all_erp_dynamic'), true);

    // 2. Apparel / May mac hides Festive, Lounge, ATTP, HSD, Detention
    windowObj.setAppBusinessIndustry('apparel_fashion');
    assert.equal(windowObj.isWidgetAllowedForIndustry('festive_warehouse'), false);
    assert.equal(windowObj.isWidgetAllowedForIndustry('lounge_hero'), false);
    assert.equal(windowObj.isSubmoduleAllowedForIndustry('inventory', 'food_safety'), false);
    assert.equal(windowObj.isSubmoduleAllowedForIndustry('inventory', 'stock_expiry'), false);
    assert.equal(windowObj.isSubmoduleAllowedForIndustry('sales', 'retailpos'), true);
    assert.equal(elements.hubMiniCardDetention.style.display, 'none');
    assert.equal(elements.hubTabPos2.style.display, '');
    assert.equal(elements.hubWidgetCard_lounge_hero.style.display, 'none');
    assert.equal(elements.hubWidgetCard_festive_warehouse.style.display, 'none');

    // 3. Construction / Xay dung hides Festive, Lounge, ATTP, HSD, Detention, Retail POS
    windowObj.setAppBusinessIndustry('construction_materials');
    assert.equal(windowObj.isWidgetAllowedForIndustry('festive_warehouse'), false);
    assert.equal(windowObj.isWidgetAllowedForIndustry('lounge_hero'), false);
    assert.equal(windowObj.isWidgetAllowedForIndustry('quick_pos'), false);
    assert.equal(windowObj.isSubmoduleAllowedForIndustry('sales', 'retailpos'), false);
    assert.equal(windowObj.isSubmoduleAllowedForIndustry('inventory', 'stock_in'), true);
    assert.equal(elements.hubTabPos2.style.display, 'none');

    // 4. F&B / Bakery shows Lounge, ATTP, HSD and hides Festive & Detention
    windowObj.setAppBusinessIndustry('fnb_bakery');
    assert.equal(windowObj.isWidgetAllowedForIndustry('lounge_hero'), true);
    assert.equal(windowObj.isWidgetAllowedForIndustry('food_safety_fast'), true);
    assert.equal(windowObj.isWidgetAllowedForIndustry('festive_warehouse'), false);
    assert.equal(elements.hubMiniCardDetention.style.display, 'none');

    // 5. Pharma / Cosmetics keeps FEFO stock_expiry while hiding Festive, Lounge, ATTP
    windowObj.setAppBusinessIndustry('pharma_cosmetics');
    assert.equal(windowObj.isWidgetAllowedForIndustry('fefo_expiry'), true);
    assert.equal(windowObj.isSubmoduleAllowedForIndustry('inventory', 'stock_expiry'), true);
    assert.equal(windowObj.isSubmoduleAllowedForIndustry('inventory', 'food_safety'), false);
    assert.equal(windowObj.isWidgetAllowedForIndustry('festive_warehouse'), false);
});
