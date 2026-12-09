const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const acorn = require('acorn');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'js_module_lounge.html'), 'utf8');
const modal = fs.readFileSync(path.join(__dirname, '..', 'modal_lounge.html'), 'utf8');
const mobileCss = fs.readFileSync(path.join(__dirname, '..', 'css_mobile.html'), 'utf8');
const script = [...source.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)][0][1];
const ast = acorn.parse(script, { ecmaVersion: 'latest', sourceType: 'script' });

function getFunctionSource(name) {
    let result = '';
    const visit = (node) => {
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

class FakeElement {
    constructor(tagName) {
        this.tagName = tagName;
        this.children = [];
        this.attributes = {};
        this.listeners = {};
        this.hidden = false;
        this._innerHTML = '';
    }

    set innerHTML(value) {
        this._innerHTML = value;
        this.children = [];
    }

    get innerHTML() {
        return this._innerHTML;
    }

    appendChild(child) {
        this.children.push(child);
        return child;
    }

    addEventListener(name, callback) {
        this.listeners[name] = callback;
    }

    setAttribute(name, value) {
        this.attributes[name] = String(value);
    }
}

function createMenuHarness() {
    const context = {
        currentLoungeCategories: [
            { id: 'cat-b', name: 'Beta' },
            { id: 'cat-a', name: 'Alpha' }
        ],
        document: {
            createElement(tagName) {
                return new FakeElement(tagName);
            }
        },
        window: {}
    };
    const functions = [
        'let loungeMenuMobileExpandedCategoryId;',
        'let testItems = [];',
        'let testContainer = null;',
        'const loungeFormatMoney = value => String(value);',
        'function updateLoungeMenuDisplay() { renderLoungeMobileMenuItems(testItems, testContainer); }',
        getFunctionSource('getLoungeMobileMenuCategoryGroups'),
        getFunctionSource('renderLoungeMobileMenuItems'),
        'window.renderMenu = function (items, container) {' +
            'testItems = items; testContainer = container;' +
            'renderLoungeMobileMenuItems(items, container);' +
            '};'
    ].join('\n');
    vm.runInNewContext(functions, context);
    return context;
}

test('mobile Lounge menu groups items by category title in alphabetical order', () => {
    const context = createMenuHarness();
    const items = [
        { category: 'cat-b', nameVn: 'Item B' },
        { category: 'cat-a', nameVn: 'Item A' },
        { category: 'cat-b', nameVn: 'Item B2' }
    ];
    const container = new FakeElement('div');
    context.window.renderMenu(items, container);

    assert.equal(container.children.length, 2);
    assert.equal(container.children[0].children[0].children[0].textContent, 'Alpha');
    assert.equal(container.children[1].children[0].children[0].textContent, 'Beta');
    assert.equal(container.children[0].children[1].children.length, 1);
    assert.equal(container.children[1].children[1].children.length, 2);
});

test('mobile Lounge menu opens the first category by default and allows one category at a time', () => {
    const context = createMenuHarness();
    const items = [
        { id: 'item-b', category: 'cat-b', nameVn: 'Item B', price: 1000 },
        { id: 'item-a', category: 'cat-a', nameVn: 'Item A', price: 2000 }
    ];
    const container = new FakeElement('div');
    context.window.renderMenu(items, container);

    assert.equal(container.children[0].children[0].attributes['aria-expanded'], 'true');
    assert.equal(container.children[1].children[0].attributes['aria-expanded'], 'false');

    container.children[0].children[0].listeners.click();
    assert.equal(container.children[0].children[1].hidden, true);
    assert.equal(container.children[1].children[1].hidden, true);

    container.children[1].children[0].listeners.click();
    assert.equal(container.children[0].children[1].hidden, true);
    assert.equal(container.children[1].children[1].hidden, false);
});

test('mobile Lounge menu keeps desktop grid and uses a mobile-only list container', () => {
    assert.match(modal, /id="loungeMenuGrid"/);
    assert.match(modal, /id="loungeMenuMobileList"/);
    assert.match(mobileCss, /body\.mobile-flow-active #loungeWorkspaceLayer #loungeScreen_menu #loungeMenuGrid\s*\{\s*display:\s*none !important;/);
    assert.match(mobileCss, /body\.mobile-flow-active #loungeWorkspaceLayer #loungeScreen_menu #loungeMenuMobileList\s*\{\s*display:\s*flex !important;/);
});

test('mobile Lounge menu preserves recipe and Order actions for each item', () => {
    const context = createMenuHarness();
    const calls = [];
    context.window.goToRecipeDetail = (recipeId) => calls.push(['recipe', recipeId]);
    context.window.addLoungeItemToPosDirect = (itemId) => calls.push(['order', itemId]);
    const container = new FakeElement('div');
    context.window.renderMenu([
        { id: 'item-a', recipeId: 'recipe-a', category: 'cat-a', nameVn: 'Item A', price: 2000 }
    ], container);

    const actions = container.children[0].children[1].children[0].children[1].children[1];
    actions.children[0].listeners.click();
    actions.children[1].listeners.click();
    assert.deepEqual(calls, [['recipe', 'recipe-a'], ['order', 'item-a']]);
});
