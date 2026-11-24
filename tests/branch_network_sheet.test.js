const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function readScript(fileName) {
    const html = fs.readFileSync(path.join(__dirname, '..', fileName), 'utf8');
    const scripts = Array.from(html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi));
    assert.equal(scripts.length, 1, `${fileName} should contain one script`);
    return scripts[0][1];
}

test('branch network module in js_module_settings.html references Google Sheets data and provides full CRUD', () => {
    const script = readScript('js_module_settings.html');
    assert.doesNotThrow(() => new Function(script), 'js_module_settings.html should parse without syntax error');

    // Setup DOM and VM context
    const storage = new Map();
    const elements = new Map();

    function mockElement(id) {
        if (!elements.has(id)) {
            elements.set(id, {
                id,
                value: '',
                innerText: '',
                innerHTML: '',
                className: '',
                style: {
                    display: '',
                    setProperty(prop, val) { this[prop] = val; }
                },
                classList: {
                    add() {},
                    remove() {}
                },
                children: [],
                appendChild(c) { this.children.push(c); },
                selected: false,
                closest: () => null,
                querySelectorAll: () => [],
                querySelector: () => null,
                addEventListener: () => {}
            });
        }
        return elements.get(id);
    }

    const context = {
        console,
        setTimeout: () => {},
        clearTimeout: () => {},
        setInterval: () => {},
        clearInterval: () => {},
        window: {},
        localStorage: {
            getItem: (k) => storage.get(k) || null,
            setItem: (k, v) => storage.set(k, String(v)),
            removeItem: (k) => storage.delete(k)
        },
        sessionStorage: {
            getItem: () => 'mock-token',
            setItem: () => {},
            removeItem: () => {}
        },
        document: {
            getElementById: (id) => mockElement(id),
            body: {
                insertAdjacentHTML: () => {},
                appendChild: () => {}
            },
            createElement: (tag) => ({
                tag,
                value: '',
                innerText: '',
                innerHTML: '',
                className: '',
                children: [],
                appendChild(c) { this.children.push(c); },
                closest: () => null,
                querySelectorAll: () => [],
                querySelector: () => null,
                addEventListener: () => {}
            }),
            querySelectorAll: () => [],
            querySelector: () => null
        },
        isDevOrAdminUser: () => true,
        isUserAdmin: () => true,
        showToast: () => {},
        logAuditEvent: () => {}
    };
    context.window = context;

    vm.createContext(context);
    vm.runInContext(script, context);

    // Verify window exports
    assert.equal(typeof context.loadBranches, 'function');
    assert.equal(typeof context.saveBranches, 'function');
    assert.equal(typeof context.renderBranchesTable, 'function');
    assert.equal(typeof context.filterBranchList, 'function');
    assert.equal(typeof context.openBranchEditorModal, 'function');
    assert.equal(typeof context.handleSaveBranchForm, 'function');
    assert.equal(typeof context.deleteBranch, 'function');
    assert.equal(typeof context.setActiveBranch, 'function');
    assert.equal(typeof context.refreshBranchesFromSheet, 'function');
    assert.equal(typeof context.onBranchPresetSelected, 'function');
    assert.ok(Array.isArray(context.DEFAULT_ERP_BRANCHES));

    // Verify DEFAULT_ERP_BRANCHES has no hardcoded Annam Gourmet legacy seeds
    const branches = context.DEFAULT_ERP_BRANCHES;
    assert.equal(branches.length, 0, 'DEFAULT_ERP_BRANCHES should be empty (no legacy company seed data)');

    // Create first branch CN-TEST-01 via handleSaveBranchForm
    mockElement('editBranchIndex').value = '-1';
    mockElement('editBranchCode').value = 'CN-TEST-01';
    mockElement('editDetailsStore').value = 'Chi Nhánh Trung Tâm 01';
    mockElement('editBranchName').value = 'XPODS STORE TRUNG TÂM';
    mockElement('editBranchWarehouse').value = 'KHO-TT-01';
    mockElement('editBranchSite').value = 'SITE-01';
    mockElement('editWarehouseMJ').value = 'KHO-LC-01';
    mockElement('editFestiveWarehouse').value = 'SITE-01_FESTIVE';
    mockElement('editBranchType').value = 'POS_RETAIL';
    mockElement('editBranchAddress').value = '100 Nguyễn Huệ, Quận 1';
    mockElement('editBranchCity').value = 'TP. Hồ Chí Minh';
    mockElement('editBranchTaxCode').value = '0109998888';
    mockElement('editBranchPhone').value = '0901000111';
    context.handleSaveBranchForm({ preventDefault() {} });

    // Create second branch CN-TEST-02 via handleSaveBranchForm
    mockElement('editBranchIndex').value = '-1';
    mockElement('editBranchCode').value = 'CN-TEST-02';
    mockElement('editDetailsStore').value = 'Store Test HCM';
    mockElement('editBranchName').value = 'XPODS STORE TEST 02';
    mockElement('editBranchWarehouse').value = 'KHO-HCM-02';
    mockElement('editBranchSite').value = 'SITE-TEST';
    mockElement('editWarehouseMJ').value = 'KHO-LC-02';
    mockElement('editFestiveWarehouse').value = 'SITE-TEST_FESTIVE';
    mockElement('editBranchType').value = 'POS_RETAIL';
    mockElement('editBranchAddress').value = '123 Đường Test, Quận 1';
    mockElement('editBranchCity').value = 'TP. Hồ Chí Minh';
    mockElement('editBranchTaxCode').value = '0109998888-001';
    mockElement('editBranchPhone').value = '0901234567';

    context.handleSaveBranchForm({ preventDefault() {} });
    let savedBranches = context.loadBranches();
    assert.equal(savedBranches.length, 2);

    // Test renderBranchesTable
    mockElement('branchesTableBody').children = [];
    context.renderBranchesTable();
    assert.ok(context.document.getElementById('kpiTotalBranches').innerText.includes('Chi Nhánh'));
    assert.equal(context.document.getElementById('branchesTableBody').children.length, 2);

    const added = savedBranches.find(b => b.code === 'CN-TEST-02');
    assert.ok(added, 'New branch should be saved to branches list');
    assert.equal(added.detailsStore, 'Store Test HCM');
    assert.equal(added.festiveWarehouse, 'SITE-TEST_FESTIVE');

    // Test edit branch
    const addedIdx = savedBranches.findIndex(b => b.code === 'CN-TEST-02');
    mockElement('editBranchIndex').value = String(addedIdx);
    mockElement('editBranchCode').value = 'CN-TEST-02';
    mockElement('editDetailsStore').value = 'Store Test HCM Updated';
    mockElement('editBranchName').value = 'XPODS STORE TEST UPDATED';
    context.handleSaveBranchForm({ preventDefault() {} });

    savedBranches = context.loadBranches();
    assert.equal(savedBranches[addedIdx].name, 'XPODS STORE TEST UPDATED');

    // Test setActiveBranch
    context.setActiveBranch(addedIdx);
    savedBranches = context.loadBranches();
    assert.equal(savedBranches[addedIdx].isActive, true);
    assert.equal(storage.get('currentStoreName'), 'XPODS STORE TEST UPDATED');

    // Test delete branch (active branch should NOT be deleted)
    context.deleteBranch(addedIdx);
    savedBranches = context.loadBranches();
    assert.ok(savedBranches.some(b => b.code === 'CN-TEST-02'), 'Active branch must not be deleted');

    // Deactivate by setting another active, then delete
    context.setActiveBranch(0);
    const updatedAddedIdx = context.loadBranches().findIndex(b => b.code === 'CN-TEST-02');
    context.confirm = () => true;
    context.deleteBranch(updatedAddedIdx);
    savedBranches = context.loadBranches();
    assert.ok(!savedBranches.some(b => b.code === 'CN-TEST-02'), 'Branch should be successfully deleted after confirmation');
});

test('modal_settings.html contains 10 aligned table columns and preset dropdown referencing Google Sheets', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'modal_settings.html'), 'utf8');

    // Check branch table header column count inside storeConfigManagementModal
    const modalSection = html.slice(html.indexOf('id="storeConfigManagementModal"'), html.indexOf('id="branchEditorModal"'));
    const theadMatch = modalSection.match(/<thead[^>]*>([\s\S]*?)<\/thead>/i);
    assert.ok(theadMatch, 'Should find thead in storeConfigManagementModal');
    const thMatches = Array.from(theadMatch[1].matchAll(/<th\b/gi));
    assert.equal(thMatches.length, 10, 'Table thead should have exactly 10 columns matching tbody');

    // Check submodal preset dropdown and fields
    assert.match(html, /id="editBranchPresetSelector"/);
    assert.match(html, /id="editDetailsStore"/);
    assert.match(html, /id="editBranchCode"/);
    assert.match(html, /id="editBranchWarehouse"/);
    assert.match(html, /id="editBranchSite"/);
    assert.match(html, /id="editWarehouseMJ"/);
    assert.match(html, /id="editFestiveWarehouse"/);
    assert.match(html, /id="editBranchName"/);
    assert.match(html, /id="editBranchType"/);
    assert.match(html, /id="btnRefreshBranches"/);
    assert.match(html, /refreshBranchesFromSheet\(\)/);
});

test('code.gs includes backend functions getBranchNetworkFullData, saveBranchNetworkItem, deleteBranchNetworkItem', () => {
    const code = fs.readFileSync(path.join(__dirname, '..', 'code.gs'), 'utf8');

    assert.match(code, /function getBranchNetworkFullData\s*\(/);
    assert.match(code, /function saveBranchNetworkItem\s*\(/);
    assert.match(code, /function deleteBranchNetworkItem\s*\(/);
    assert.match(code, /ss\.getSheetByName\(WAREHOUSE_CONFIG\)/);
    assert.match(code, /ss\.getSheetByName\(CONFIG_SHEET\)/);
});
