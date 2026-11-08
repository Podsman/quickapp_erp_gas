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
