const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const acorn = require('acorn');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'js_module_lounge.html'), 'utf8');
const backend = fs.readFileSync(path.join(__dirname, '..', 'lounge_pos_backend.gs'), 'utf8');
const modal = fs.readFileSync(path.join(__dirname, '..', 'modal_lounge.html'), 'utf8');
const script = [...source.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)][0][1];
const ast = acorn.parse(script, { ecmaVersion: 'latest', sourceType: 'script' });

function getFunctionSource(name) {
    let result = '';
    const visit = node => {
        if (!node || typeof node !== 'object') return;
        if (node.type === 'FunctionDeclaration' && node.id.name === name) {
            result = script.slice(node.start, node.end);
        }
        for (const value of Object.values(node)) {
            if (Array.isArray(value)) value.forEach(visit);
            else if (value && typeof value === 'object') visit(value);
        }
    };
    visit(ast);
    assert.ok(result, `${name} must exist`);
    return result;
}

function getWindowFunctionSource(name) {
    let result = '';
    const visit = node => {
        if (!node || typeof node !== 'object') return;
        if (node.type === 'AssignmentExpression' &&
            node.left.type === 'MemberExpression' &&
            node.left.object.name === 'window' &&
            node.left.property.name === name &&
            node.right.type === 'FunctionExpression') {
            result = script.slice(node.right.start, node.right.end);
        }
        for (const value of Object.values(node)) {
            if (Array.isArray(value)) value.forEach(visit);
            else if (value && typeof value === 'object') visit(value);
        }
    };
    visit(ast);
    assert.ok(result, `window.${name} must exist`);
    return result;
}

class FakeElement {
    constructor(id = '') {
        this.id = id;
        this.children = [];
        this.attributes = {};
        this.listeners = {};
        this.classList = {
            values: new Set(),
            toggle: (name, force) => {
                if (force) this.classList.values.add(name);
                else this.classList.values.delete(name);
            }
        };
        this.style = {};
        this.disabled = false;
        this._innerHTML = '';
    }

    set innerHTML(value) {
        this._innerHTML = value;
        this.children = [];
    }
    get innerHTML() { return this._innerHTML; }
    appendChild(child) { this.children.push(child); return child; }
    addEventListener(name, callback) { this.listeners[name] = callback; }
    setAttribute(name, value) { this.attributes[name] = String(value); }
}

function createTableHarness() {
    const container = new FakeElement('loungeMobileTablesByArea');
    const elements = {
        loungeMobileTablesByArea: container,
        loungeMobilePosStatusHint: new FakeElement('loungeMobilePosStatusHint'),
        loungeMobilePosStatusAvailable: new FakeElement('loungeMobilePosStatusAvailable'),
        loungeMobilePosStatusOccupied: new FakeElement('loungeMobilePosStatusOccupied'),
        loungeMobilePosStatusDraft: new FakeElement('loungeMobilePosStatusDraft'),
        loungeMobilePosCountAvailable: new FakeElement('loungeMobilePosCountAvailable'),
        loungeMobilePosCountOccupied: new FakeElement('loungeMobilePosCountOccupied'),
        loungeMobilePosCountDraft: new FakeElement('loungeMobilePosCountDraft')
    };
    const context = { container, elements };
    vm.runInNewContext([
        'var loungeMobilePosActorUsername = "alice";',
        'var loungeMobilePosStoreCode = "RGSTBP";',
        'var loungeMobilePosStatusFilter = "available";',
        'var loungeMobilePosView = "tables";',
        'const elements = this.elements;',
        'const window = this.window = {};',
        'const document = { getElementById: id => elements[id] || null };',
        'const LOUNGE_AREAS = ' + JSON.stringify([
            { id: 'all', name: 'All' },
            { id: 'bar', name: 'Bar' },
            { id: 'hall', name: 'Hall' }
        ]) + ';',
        'var loungeTablesStore = ' + JSON.stringify([
            { code: 'B-01', name: 'Table 1', areaId: 'bar', areaName: 'Bar', seats: 2, type: 'Bar chair', status: 'available' },
            { code: 'B-02', name: 'Table 2', areaId: 'bar', areaName: 'Bar', seats: 2, type: 'Bar chair', status: 'occupied', ownerUsername: 'bob' },
            { code: 'B-03', name: 'Table 3', areaId: 'bar', areaName: 'Bar', seats: 2, type: 'Bar chair', status: 'occupied', ownerUsername: 'alice' },
            { code: 'L-01', name: 'Table 4', areaId: 'hall', areaName: 'Hall', seats: 4, type: 'Sofa', status: 'draft_printed', ownerUsername: 'alice' }
        ]) + ';',
        'function loungeInventoryEscape(value) { return String(value || ""); }',
        getFunctionSource('getLoungeMobileTableState'),
        getFunctionSource('renderLoungeMobileTableList'),
        'window.filterLoungeMobileTablesByStatus = ' + getWindowFunctionSource('filterLoungeMobileTablesByStatus') + ';'
    ].join('\n'), context);
    return { context, container };
}

function createMenuHarness() {
    const elements = {
        loungeMobilePosMenuList: new FakeElement('loungeMobilePosMenuList'),
        loungeMobilePosPageInfo: new FakeElement('loungeMobilePosPageInfo'),
        loungeMobilePosPageControls: new FakeElement('loungeMobilePosPageControls')
    };
    const context = {
        currentLoungeCategories: [
            { id: 'coffee', name: 'Coffee' },
            { id: 'tea', name: 'Tea' }
        ],
        currentLoungeMenuData: [
            { id: '1', code: 'COF-1', nameVn: 'Latte', category: 'coffee', price: 50000 },
            { id: '2', code: 'TEA-1', nameVn: 'Green tea', category: 'tea', price: 30000 },
            { id: '3', code: 'COF-2', nameVn: 'Espresso', category: 'coffee', price: 40000 }
        ],
        loungeMobilePosSearchQuery: '',
        loungeMobilePosPage: 1,
        loungePosRowsPerPage: 2,
        loungeMobilePosCanEdit: true,
        document: {
            getElementById: id => elements[id] || null,
            createElement: () => new FakeElement()
        },
        window: {},
        FakeElement,
        elements
    };
    vm.runInNewContext([
        'let loungeMobilePosSearchQuery = "";',
        'let loungeMobilePosPage = 1;',
        'let loungeMobilePosCanEdit = true;',
        'const loungePosRowsPerPage = 2;',
        'const loungeFormatMoney = value => String(value);',
        'const currentLoungeMenuData = ' + JSON.stringify(context.currentLoungeMenuData) + ';',
        'const currentLoungeCategories = ' + JSON.stringify(context.currentLoungeCategories) + ';',
        'function loungeInventoryEscape(value) { return String(value || ""); }',
        'function getLoungeMobilePosTable() {}',
        getFunctionSource('getLoungeMobileMenuCategoryGroups'),
        getFunctionSource('renderLoungeMobilePosMenu'),
        'window.renderMenu = renderLoungeMobilePosMenu;',
        'window.setSearch = function (query) { loungeMobilePosSearchQuery = query; loungeMobilePosPage = 1; renderLoungeMobilePosMenu(); };',
        'window.setPage = function (page) { loungeMobilePosPage = page; renderLoungeMobilePosMenu(); };'
    ].join('\n'), context);
    return { context, elements };
}

test('mobile POS status tabs filter area-grouped tables while retaining four visual states', () => {
    const { context, container } = createTableHarness();
    assert.equal(context.getLoungeMobileTableState(context.loungeTablesStore[0]).className, 'is-available');
    assert.equal(context.getLoungeMobileTableState(context.loungeTablesStore[1]).className, 'is-other');
    assert.equal(context.getLoungeMobileTableState(context.loungeTablesStore[2]).className, 'is-mine');
    assert.equal(context.getLoungeMobileTableState(context.loungeTablesStore[3]).className, 'is-draft');

    context.renderLoungeMobileTableList();
    assert.match(container.innerHTML, /lounge-mobile-table-row is-available/);
    assert.equal(context.elements.loungeMobilePosCountOccupied.innerText, 2);

    context.window.filterLoungeMobileTablesByStatus('occupied');
    assert.equal((container.innerHTML.match(/<section/g) || []).length, 1);
    assert.match(container.innerHTML, /lounge-mobile-table-row is-mine/);
    assert.match(container.innerHTML, /lounge-mobile-table-row is-other/);
    assert.equal(context.elements.loungeMobilePosStatusOccupied.attributes['aria-pressed'], 'true');

    context.window.filterLoungeMobileTablesByStatus('draft_printed');
    assert.match(container.innerHTML, /lounge-mobile-table-row is-draft/);
    context.window.filterLoungeMobileTablesByStatus('available');
    assert.match(container.innerHTML, /lounge-mobile-table-row is-available/);
});

test('mobile POS menu search and pagination render only the selected page', () => {
    const { context, elements } = createMenuHarness();
    context.window.renderMenu();
    assert.equal(elements.loungeMobilePosPageInfo.textContent, '1-2 / 3 món');
    assert.equal(elements.loungeMobilePosMenuList.children.length, 2);

    context.window.setPage(2);
    assert.equal(elements.loungeMobilePosPageInfo.textContent, '3-3 / 3 món');
    assert.equal(elements.loungeMobilePosMenuList.children.length, 1);

    context.window.setSearch('green');
    assert.equal(elements.loungeMobilePosPageInfo.textContent, '1-1 / 1 món');
    assert.equal(elements.loungeMobilePosMenuList.children.length, 1);
    assert.equal(elements.loungeMobilePosMenuList.children[0].children[0].textContent, 'Tea (1)');
});

test('mobile POS replaces old order tabs with three status tabs and guards read-only controls', () => {
    for (const id of ['Available', 'Occupied', 'Draft']) {
        assert.match(modal, new RegExp(`id="loungeMobilePosStatus${id}"`));
    }
    assert.doesNotMatch(modal, /loungeMobilePosTab(Cart|Functions|Categories)/);
    const actions = [new FakeElement(), new FakeElement(), new FakeElement()];
    const elements = {};
    const controls = actions;
    elements.loungeMobilePosActions = new FakeElement('loungeMobilePosActions');
    elements.loungeMobileDiscountSelect = new FakeElement('loungeMobileDiscountSelect');
    elements.loungeMobilePosClearButton = new FakeElement('loungeMobilePosClearButton');
    const context = {
        window: {},
        document: {
            getElementById: id => elements[id] || null,
            querySelectorAll: () => controls
        },
    };
    vm.runInNewContext([
        'var loungeMobilePosCanEdit = false;',
        'const document = this.document;',
        'const window = this.window;',
        getFunctionSource('updateLoungeMobilePosAccess')
    ].join('\n'), context);
    context.updateLoungeMobilePosAccess();
    assert.ok(actions.every(button => button.disabled));
    assert.equal(elements.loungeMobileDiscountSelect.disabled, true);
    assert.equal(elements.loungeMobilePosClearButton.disabled, true);

    assert.match(backend, /function markLoungePosTableDraftPrinted/);
    assert.match(script, /runLoungeMobilePosApi\('markLoungePosTableDraftPrinted'/);
});

test('backend and mobile client use the same complete table-code list', () => {
    const backendCodes = [...backend.matchAll(/'((?:B|L|VIP|SV|MV)-\d+)'/g)].map(match => match[1]);
    const clientCodes = [...script.matchAll(/code: '(?:B|L|VIP|SV|MV)-\d+'/g)]
        .map(match => match[0].match(/'([^']+)'/)[1]);
    assert.deepEqual([...new Set(backendCodes)], [...new Set(clientCodes)]);
});
