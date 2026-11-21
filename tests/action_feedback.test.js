const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'js_module_action_feedback.html'), 'utf8');
const script = [...source.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)][0][1];
const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const integrationFiles = [
    'js_module_employee.html',
    'js_module_expiry.html',
    'js_module_movement.html',
    'js_module_pos.html',
    'js_module_purchase.html',
    'js_module_retail_pos.html',
    'js_module_sales.html',
    'js_module_activation.html'
].map(file => fs.readFileSync(path.join(root, file), 'utf8'));

function createHarness() {
    const buttons = new Map();
    const document = {
        getElementById(id) { return buttons.get(id) || null; },
        createElement(tagName) {
            return {
                tagName,
                attributes: {},
                setAttribute(name, value) { this.attributes[name] = String(value); }
            };
        },
        createTextNode(value) { return { textContent: value }; }
    };
    const context = { window: {}, document };
    vm.runInNewContext(script, context);

    function makeButton(id, html = '<i>Save</i>', disabled = false) {
        const attributes = {};
        const children = [];
        const button = {
            id,
            disabled,
            attributes,
            children,
            set innerHTML(value) { this.html = value; },
            get innerHTML() { return this.html; },
            getAttribute(name) { return Object.prototype.hasOwnProperty.call(attributes, name) ? attributes[name] : null; },
            setAttribute(name, value) { attributes[name] = String(value); },
            removeAttribute(name) { delete attributes[name]; },
            replaceChildren() { children.length = 0; },
            appendChild(child) { children.push(child); }
        };
        button.innerHTML = html;
        buttons.set(id, button);
        return button;
    }

    return { feedback: context.window.ActionFeedback, makeButton };
}

test('shared action helper loads before the modules that use it', () => {
    assert.ok(index.indexOf("include('js_module_action_feedback')") < index.indexOf("include('js_core')"));
    for (const moduleSource of integrationFiles) {
        assert.match(moduleSource, /window\.ActionFeedback\.begin/);
    }
});

test('busy action disables the button, announces progress, and restores original state once', () => {
    const { feedback, makeButton } = createHarness();
    const button = makeButton('saveButton');

    const finish = feedback.begin(button, { label: 'Đang lưu...', key: 'save' });
    assert.equal(button.disabled, true);
    assert.equal(button.getAttribute('aria-busy'), 'true');
    assert.equal(button.children[0].className, 'fa-solid fa-spinner fa-spin');
    assert.equal(button.children[1].textContent, ' Đang lưu...');
    assert.equal(feedback.isBusy('save'), true);
    assert.equal(feedback.begin(button, { label: 'Đang lưu...', key: 'save' }), null);

    finish();
    finish();
    assert.equal(button.disabled, false);
    assert.equal(button.getAttribute('aria-busy'), null);
    assert.equal(button.innerHTML, '<i>Save</i>');
    assert.equal(feedback.isBusy('save'), false);
});

test('shared operation key locks desktop and mobile controls together', () => {
    const { feedback, makeButton } = createHarness();
    const desktopButton = makeButton('desktopSave');
    const mobileButton = makeButton('mobileSave');

    const finish = feedback.begin(desktopButton, {
        label: 'Đang lưu...',
        key: 'quote-save',
        buttons: [desktopButton, mobileButton],
        busyButtons: [desktopButton]
    });

    assert.equal(desktopButton.disabled, true);
    assert.equal(mobileButton.disabled, true);
    assert.equal(mobileButton.innerHTML, '<i>Save</i>');
    assert.equal(mobileButton.getAttribute('aria-busy'), null);
    assert.equal(feedback.begin(mobileButton, { label: 'Đang lưu...', key: 'quote-save' }), null);
    finish();
    assert.equal(desktopButton.disabled, false);
    assert.equal(mobileButton.disabled, false);
});

test('promise actions restore controls after success and rejection', async () => {
    const { feedback, makeButton } = createHarness();
    const button = makeButton('asyncSave');
    let resolveAction;
    const result = feedback.run(button, { label: 'Đang lưu...' }, () => new Promise(resolve => {
        resolveAction = resolve;
    }));

    assert.equal(button.disabled, true);
    resolveAction('saved');
    assert.equal(await result, 'saved');
    assert.equal(button.disabled, false);

    await assert.rejects(
        feedback.run(button, { label: 'Đang lưu...' }, () => Promise.reject(new Error('save failed'))),
        /save failed/
    );
    assert.equal(button.disabled, false);
});

test('synchronous errors restore the button and rethrow', () => {
    const { feedback, makeButton } = createHarness();
    const button = makeButton('syncSave');

    assert.throws(
        () => feedback.run(button, { label: 'Đang lưu...' }, () => { throw new Error('failed'); }),
        /failed/
    );
    assert.equal(button.disabled, false);
    assert.equal(button.innerHTML, '<i>Save</i>');
});
