const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

test('closing a Lounge feature returns to Lounge overview before closing the workspace', () => {
    const loungeScript = fs.readFileSync(path.join(__dirname, '..', 'js_module_lounge.html'), 'utf8');
    const loungeView = fs.readFileSync(path.join(__dirname, '..', 'modal_lounge.html'), 'utf8');
    assert.equal((loungeView.match(/onclick="closeLoungeScreen\(\)"/g) || []).length, 3);
    assert.match(loungeView, /openBOMModal\(\); closeLoungeWorkspace\(\)/);

    const showScreen = loungeScript.match(
        /window\.showLoungeScreen = function \(screenName\) \{[\s\S]*?\n        \};/
    );
    const closeScreen = loungeScript.match(
        /window\.closeLoungeScreen = function \(\) \{[\s\S]*?\n        \};/
    );
    const closeWorkspace = loungeScript.match(
        /window\.closeLoungeWorkspace = function \(\) \{[\s\S]*?\n        \};/
    );
    assert.ok(showScreen, 'Lounge screen navigation should exist');
    assert.ok(closeScreen, 'Lounge screen close handler should exist');
    assert.ok(closeWorkspace, 'Lounge workspace close handler should exist');

    const elements = new Map();
    const getElementById = id => {
        if (!elements.has(id)) {
            elements.set(id, {
                style: { display: 'none' },
                classList: {
                    add() {},
                    remove() {},
                    toggle() {}
                },
                scrollTop: 0
            });
        }
        return elements.get(id);
    };
    let dashboardOpenCalls = 0;
    getElementById('loungeWorkspaceLayer').style.display = 'flex';
    const context = vm.createContext({
        document: { getElementById: getElementById },
        openDashboardHub() { dashboardOpenCalls += 1; }
    });
    context.window = context;
    vm.runInContext("let currentLoungeScreen = 'overview';", context);
    vm.runInContext(`${showScreen[0]}\n${closeWorkspace[0]}\n${closeScreen[0]}`, context);

    context.showLoungeScreen('menu');
    context.closeLoungeScreen();

    assert.equal(getElementById('loungeScreen_overview').style.display, 'block');
    assert.equal(getElementById('loungeScreen_menu').style.display, 'none');
    assert.equal(getElementById('loungeWorkspaceLayer').style.display, 'flex');
    assert.equal(dashboardOpenCalls, 0);

    context.closeLoungeScreen();
    assert.equal(getElementById('loungeWorkspaceLayer').style.display, 'none');
    assert.equal(dashboardOpenCalls, 1);
});
