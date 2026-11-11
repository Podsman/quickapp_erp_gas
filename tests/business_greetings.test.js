const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function createMockSandbox(customElements = {}) {
    const sandbox = {
        window: {
            addEventListener: () => {},
            removeEventListener: () => {}
        },
        document: {
            getElementById: (id) => customElements[id] || null,
            addEventListener: () => {},
            removeEventListener: () => {},
            querySelectorAll: () => []
        },
        localStorage: {
            getItem: () => null,
            setItem: () => {}
        },
        console: { log: () => {} }
    };
    sandbox.window.window = sandbox.window;
    sandbox.window.document = sandbox.document;
    sandbox.window.localStorage = sandbox.localStorage;
    return sandbox;
}

test('view_dashboard_hub.html has id="hubGreetingHeadline" and polite greeting box markup', () => {
    const hubHtml = fs.readFileSync(path.join(__dirname, '..', 'view_dashboard_hub.html'), 'utf8');
    assert.match(hubHtml, /id="hubGreetingHeadline"/, 'view_dashboard_hub.html must have id="hubGreetingHeadline"');
    assert.match(hubHtml, /updateHubBusinessGreeting\(/, 'view_dashboard_hub.html should trigger updateHubBusinessGreeting');
    assert.match(hubHtml, /class="hub-greeting-box max-w-md"/, 'Greeting box should have max-w-md');
});

test('js_module_auth.html exports DASHBOARD_BUSINESS_GREETINGS with ~30 polite greetings across 4 periods', () => {
    const authHtml = fs.readFileSync(path.join(__dirname, '..', 'js_module_auth.html'), 'utf8');
    const scriptMatch = authHtml.match(/<script>([\s\S]*?)<\/script>/);
    assert.ok(scriptMatch, 'js_module_auth.html must contain a script tag');

    const sandbox = createMockSandbox();
    vm.createContext(sandbox);
    vm.runInContext(scriptMatch[1], sandbox);

    const greetings = sandbox.window.DASHBOARD_BUSINESS_GREETINGS;
    assert.ok(greetings, 'DASHBOARD_BUSINESS_GREETINGS must be exported');
    assert.ok(greetings.vi, 'Vietnamese greetings must exist');
    assert.ok(greetings.vi.morning && greetings.vi.morning.length >= 7, 'Morning should have >= 7 greetings');
    assert.ok(greetings.vi.noon && greetings.vi.noon.length >= 7, 'Noon should have >= 7 greetings');
    assert.ok(greetings.vi.afternoon && greetings.vi.afternoon.length >= 7, 'Afternoon should have >= 7 greetings');
    assert.ok(greetings.vi.evening && greetings.vi.evening.length >= 7, 'Evening should have >= 7 greetings');

    const totalVi = greetings.vi.morning.length + greetings.vi.noon.length + greetings.vi.afternoon.length + greetings.vi.evening.length;
    assert.ok(totalVi >= 30, `Total greetings must be at least 30, got ${totalVi}`);

    // Verify polite business content in all greetings
    for (const period of ['morning', 'noon', 'afternoon', 'evening']) {
        for (const item of greetings.vi[period]) {
            assert.ok(item.title && item.title.trim().length > 0, 'Every greeting must have a title');
            assert.ok(item.sub && item.sub.trim().length > 0, 'Every greeting must have a sub description');
        }
    }
});

test('getBusinessDayPeriod accurately detects sáng (morning), trưa (noon), chiều (afternoon), tối (evening)', () => {
    const authHtml = fs.readFileSync(path.join(__dirname, '..', 'js_module_auth.html'), 'utf8');
    const scriptMatch = authHtml.match(/<script>([\s\S]*?)<\/script>/);

    const sandbox = createMockSandbox();
    vm.createContext(sandbox);
    vm.runInContext(scriptMatch[1], sandbox);

    const getPeriod = sandbox.window.getBusinessDayPeriod;
    assert.equal(typeof getPeriod, 'function', 'getBusinessDayPeriod must be a function');

    // Sáng: 5:00 to 10:59
    assert.equal(getPeriod(new Date(2026, 9, 31, 5, 0)), 'morning');
    assert.equal(getPeriod(new Date(2026, 9, 31, 8, 30)), 'morning');
    assert.equal(getPeriod(new Date(2026, 9, 31, 10, 59)), 'morning');

    // Trưa: 11:00 to 13:59
    assert.equal(getPeriod(new Date(2026, 9, 31, 11, 0)), 'noon');
    assert.equal(getPeriod(new Date(2026, 9, 31, 12, 15)), 'noon');
    assert.equal(getPeriod(new Date(2026, 9, 31, 13, 59)), 'noon');

    // Chiều: 14:00 to 17:59
    assert.equal(getPeriod(new Date(2026, 9, 31, 14, 0)), 'afternoon');
    assert.equal(getPeriod(new Date(2026, 9, 31, 15, 45)), 'afternoon');
    assert.equal(getPeriod(new Date(2026, 9, 31, 17, 59)), 'afternoon');

    // Tối: 18:00 to 4:59
    assert.equal(getPeriod(new Date(2026, 9, 31, 18, 0)), 'evening');
    assert.equal(getPeriod(new Date(2026, 9, 31, 21, 30)), 'evening');
    assert.equal(getPeriod(new Date(2026, 9, 31, 23, 59)), 'evening');
    assert.equal(getPeriod(new Date(2026, 9, 31, 0, 0)), 'evening');
    assert.equal(getPeriod(new Date(2026, 9, 31, 4, 59)), 'evening');
});

test('getDailyBusinessGreeting returns random greetings corresponding to period and language', () => {
    const authHtml = fs.readFileSync(path.join(__dirname, '..', 'js_module_auth.html'), 'utf8');
    const scriptMatch = authHtml.match(/<script>([\s\S]*?)<\/script>/);

    const sandbox = createMockSandbox();
    vm.createContext(sandbox);
    vm.runInContext(scriptMatch[1], sandbox);

    const getGreeting = sandbox.window.getDailyBusinessGreeting;
    assert.equal(typeof getGreeting, 'function', 'getDailyBusinessGreeting must be a function');

    const morningGreeting = getGreeting({ date: new Date(2026, 9, 31, 9, 0), lang: 'vi' });
    assert.equal(morningGreeting.period, 'morning');
    assert.ok(morningGreeting.title);
    assert.ok(morningGreeting.sub);

    const noonGreeting = getGreeting({ date: new Date(2026, 9, 31, 12, 0), lang: 'vi' });
    assert.equal(noonGreeting.period, 'noon');

    const afternoonGreeting = getGreeting({ date: new Date(2026, 9, 31, 15, 0), lang: 'vi' });
    assert.equal(afternoonGreeting.period, 'afternoon');

    const eveningGreeting = getGreeting({ date: new Date(2026, 9, 31, 20, 0), lang: 'vi' });
    assert.equal(eveningGreeting.period, 'evening');

    // Test English and French options
    const enGreeting = getGreeting({ date: new Date(2026, 9, 31, 9, 0), lang: 'en' });
    assert.equal(enGreeting.lang, 'en');
    assert.ok(enGreeting.title.includes('morning') || enGreeting.title.includes('start') || enGreeting.title.includes('day'));

    const frGreeting = getGreeting({ date: new Date(2026, 9, 31, 9, 0), lang: 'fr' });
    assert.equal(frGreeting.lang, 'fr');
    assert.ok(frGreeting.title.includes('Bonjour') || frGreeting.title.includes('matin') || frGreeting.title.includes('départ') || frGreeting.title.includes('journée') || frGreeting.title.includes('Bienvenue'));
});

test('updateHubBusinessGreeting updates DOM element and changes on each navigation back', () => {
    const authHtml = fs.readFileSync(path.join(__dirname, '..', 'js_module_auth.html'), 'utf8');
    const scriptMatch = authHtml.match(/<script>([\s\S]*?)<\/script>/);

    let mockHtml = '';
    const mockEl = {
        set innerHTML(val) { mockHtml = val; },
        get innerHTML() { return mockHtml; },
        style: {}
    };

    const sandbox = createMockSandbox({
        hubGreetingHeadline: mockEl,
        dashboardHubLayer: { style: { display: 'none' } },
        hubOverviewDashboard: { style: { display: 'block' } }
    });
    vm.createContext(sandbox);
    vm.runInContext(scriptMatch[1], sandbox);

    // Initial greeting
    sandbox.window.updateHubBusinessGreeting(false, true);
    const firstGreeting = mockHtml;
    assert.ok(firstGreeting.length > 0, 'First greeting should be rendered');
    assert.match(firstGreeting, /<span class="hub-greeting-sub">/);

    // Simulate switching away and coming back (forced update on navigation)
    sandbox.window.updateHubBusinessGreeting(false, true);
    const secondGreeting = mockHtml;
    assert.ok(secondGreeting.length > 0, 'Second greeting should be rendered');
    assert.notEqual(firstGreeting, secondGreeting, 'Second greeting should be different from first greeting');

    // Simulate another navigation return
    sandbox.window.updateHubBusinessGreeting(false, true);
    const thirdGreeting = mockHtml;
    assert.notEqual(secondGreeting, thirdGreeting, 'Third greeting should be different from second greeting');
});

test('openHubModule(overview) and openDashboardHub() automatically invoke updateHubBusinessGreeting', () => {
    const authHtml = fs.readFileSync(path.join(__dirname, '..', 'js_module_auth.html'), 'utf8');
    assert.match(authHtml, /openHubModule[\s\S]*?updateHubBusinessGreeting\(true,\s*true\)/, 'openHubModule(overview) must force greeting change');
    assert.match(authHtml, /openDashboardHub[\s\S]*?updateHubBusinessGreeting\(false,\s*true\)/, 'openDashboardHub must force greeting change');
    assert.match(authHtml, /initHubVisibilityGreetingObserver/, 'Observer function must be defined for visibility detection');
});

test('simple and friendly greetings format properly with username like "Good to see you, Noone. What\'s next?"', () => {
    const authHtml = fs.readFileSync(path.join(__dirname, '..', 'js_module_auth.html'), 'utf8');
    const scriptMatch = authHtml.match(/<script>([\s\S]*?)<\/script>/);

    const sandbox = createMockSandbox();
    vm.createContext(sandbox);
    vm.runInContext(scriptMatch[1], sandbox);

    const formatText = sandbox.window.formatHubGreetingText;
    assert.equal(typeof formatText, 'function', 'formatHubGreetingText must be exported');

    // Test with username "Noone"
    assert.equal(formatText('Good to see you, {name}.', 'Noone', false), 'Good to see you, Noone.');
    assert.equal(formatText("What's next?", 'Noone', false), "What's next?");
    assert.equal(formatText('Chào buổi sáng, {name}!', 'Noone', true), 'Chào buổi sáng, Noone!');

    // Test without username (clean fallback without awkward punctuation)
    assert.equal(formatText('Good to see you, {name}.', '', false), 'Good to see you.');
    assert.equal(formatText('Chào buổi sáng, {name}!', '', true), 'Chào buổi sáng!');
});

test('current-user greeting prefers FullName while retaining username as the account identity', () => {
    const authHtml = fs.readFileSync(path.join(__dirname, '..', 'js_module_auth.html'), 'utf8');
    const scriptMatch = authHtml.match(/<script>([\s\S]*?)<\/script>/);
    const sandbox = createMockSandbox();
    sandbox.window.currentUser = 'NV000000@DMFW';
    sandbox.window.currentUserFullName = 'Phú Nguyễn';
    vm.createContext(sandbox);
    vm.runInContext(scriptMatch[1], sandbox);

    assert.equal(sandbox.window.getCurrentUserDisplayName(), 'Phú Nguyễn');
    assert.equal(sandbox.window.getHubGreetingUserName(), 'Phú Nguyễn');
    assert.equal(sandbox.window.currentUser, 'NV000000@DMFW');

    sandbox.window.currentUserFullName = '';
    assert.equal(sandbox.window.getCurrentUserDisplayName(), 'NV000000@DMFW');
});

test('signed-in user profile labels use the shared FullName display helper', () => {
    const root = path.join(__dirname, '..');
    const auth = fs.readFileSync(path.join(root, 'js_module_auth.html'), 'utf8');
    const retailPos = fs.readFileSync(path.join(root, 'js_module_retail_pos.html'), 'utf8');
    const festive = fs.readFileSync(path.join(root, 'js_module_festive_warehouse.html'), 'utf8');
    const lounge = fs.readFileSync(path.join(root, 'js_module_lounge.html'), 'utf8');

    assert.match(auth, /el\.innerText = displayName/);
    assert.match(auth, /getCurrentUserDisplayName\(\)/);
    assert.match(retailPos, /const displayName = .*getCurrentUserDisplayName/);
    assert.match(retailPos, /userName\.innerText = displayName/);
    assert.match(retailPos, /dropdownUserName\.innerText = displayName/);
    assert.match(festive, /nameEl\.textContent = displayName/);
    assert.match(lounge, /window\.getCurrentUserDisplayName\(\)/);
});

test('dashboard refreshes the account profile when fullname is missing or equals username', () => {
    const auth = fs.readFileSync(path.join(__dirname, '..', 'js_module_auth.html'), 'utf8');
    assert.match(auth, /preloadedFullName\.toLowerCase\(\) === preloadedUsername\.toLowerCase\(\)/);
    assert.match(auth, /needsFullNameRefresh && typeof google\.script\.run\.getUserStoreDetails === 'function'/);
});

test('updateHubUserStoreUI updates dashboard user labels to FullName', () => {
    const authHtml = fs.readFileSync(path.join(__dirname, '..', 'js_module_auth.html'), 'utf8');
    const scriptMatch = authHtml.match(/<script>([\s\S]*?)<\/script>/);
    const elements = {
        hubUserName: { innerText: '' },
        hubUserAvatar: { innerText: '' },
        hubHeaderUserDisplay: { innerText: '', title: '' },
        hubProfileName: { innerText: '' },
        hubLogoutUser: { innerText: '' },
        hubPerfCashier: { innerText: '' },
        hubProfileAvatar: { innerText: '' },
        hubProfileRole: { innerText: '' }
    };
    const headerDisplayElements = [elements.hubHeaderUserDisplay];
    const sandbox = createMockSandbox(elements);
    sandbox.document.querySelectorAll = (sel) => {
        if (sel.includes('hubHeaderUserDisplay')) return headerDisplayElements;
        return [];
    };
    vm.createContext(sandbox);
    vm.runInContext(scriptMatch[1], sandbox);

    sandbox.window.updateHubUserStoreUI({
        username: 'staff01',
        fullName: 'Nguyễn Văn An',
        role: 'staff',
        store: 'RGSTBP',
        storeName: 'Store Hanoi Centre'
    });

    assert.equal(elements.hubUserName.innerText, 'Nguyễn Văn An!');
    assert.equal(elements.hubHeaderUserDisplay.innerText, 'Nguyễn Văn An');
    assert.equal(elements.hubProfileName.innerText, 'Nguyễn Văn An');
    assert.equal(elements.hubLogoutUser.innerText, 'Nguyễn Văn An');
    assert.equal(elements.hubPerfCashier.innerText, 'Nguyễn Văn An');
    assert.equal(sandbox.window.getCurrentUserDisplayName(), 'Nguyễn Văn An');
});

test('POS syncRposUserDropdownUI and getRposCashierName update labels to FullName', () => {
    const authHtml = fs.readFileSync(path.join(__dirname, '..', 'js_module_auth.html'), 'utf8');
    const authScript = authHtml.match(/<script>([\s\S]*?)<\/script>/)[1];
    const rposHtml = fs.readFileSync(path.join(__dirname, '..', 'js_module_retail_pos.html'), 'utf8');
    const rposScript = rposHtml.match(/<script>([\s\S]*?)<\/script>/)[1];

    const elements = {
        rposUserName: { innerText: '' },
        rposDropdownUserName: { innerText: '' },
        rposUserAvatar: { innerText: '', style: {} },
        rposDropdownAvatar: { innerText: '', style: {} },
        rposUserRoleText: { innerText: '' },
        rposDropdownRoleText: { innerText: '' },
        rposStoreBadgeText: { innerText: '' }
    };

    const sandbox = createMockSandbox(elements);
    vm.createContext(sandbox);
    vm.runInContext(authScript, sandbox);
    vm.runInContext(rposScript, sandbox);

    sandbox.window.currentUser = 'cashier_hn';
    sandbox.window.currentUserFullName = 'Trần Thị Bích';
    sandbox.window.syncRposUserDropdownUI();

    assert.equal(elements.rposUserName.innerText, 'Trần Thị Bích');
    assert.equal(elements.rposDropdownUserName.innerText, 'Trần Thị Bích');
    assert.equal(sandbox.window.getRposCashierName(), 'Trần Thị Bích');

    // Test fallback when FullName is missing
    sandbox.window.currentUserFullName = '';
    sandbox.window.syncRposUserDropdownUI();
    assert.equal(elements.rposUserName.innerText, 'cashier_hn');
    assert.equal(elements.rposDropdownUserName.innerText, 'cashier_hn');
    assert.equal(sandbox.window.getRposCashierName(), 'cashier_hn');
});
