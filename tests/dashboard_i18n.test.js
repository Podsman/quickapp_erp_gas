const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');

function readUtf8(relPath) {
    return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function parseEmbeddedI18nHtml(relPath, lang) {
    const html = readUtf8(relPath);
    const re = new RegExp(`<script[^>]*id="i18n-data-${lang}"[^>]*>([\\s\\S]*?)<\\/script>`, 'i');
    const match = html.match(re);
    assert.ok(match, `Missing embedded JSON script tag in ${relPath}`);
    return JSON.parse(match[1].trim());
}

function extractScriptFromHtml(relPath) {
    const html = readUtf8(relPath);
    const start = html.indexOf('<script>');
    const end = html.lastIndexOf('</script>');
    assert.ok(start !== -1 && end > start, `Missing <script> block in ${relPath}`);
    return html.slice(start + '<script>'.length, end);
}

function extractBalancedBlock(source, startToken, openChar = '{', closeChar = '}') {
    const idx = source.indexOf(startToken);
    assert.ok(idx !== -1, `Could not find token: ${startToken}`);
    const openIdx = source.indexOf(openChar, idx);
    assert.ok(openIdx !== -1, `Could not find ${openChar} after ${startToken}`);
    let depth = 0;
    let inSingle = false;
    let inDouble = false;
    let inTemplate = false;
    let inLineComment = false;
    let inBlockComment = false;
    let escape = false;
    for (let i = openIdx; i < source.length; i++) {
        const ch = source[i];
        const next = source[i + 1];
        if (inLineComment) {
            if (ch === '\n') inLineComment = false;
            continue;
        }
        if (inBlockComment) {
            if (ch === '*' && next === '/') {
                inBlockComment = false;
                i++;
            }
            continue;
        }
        if (escape) {
            escape = false;
            continue;
        }
        if (inSingle) {
            if (ch === '\\') escape = true;
            else if (ch === "'") inSingle = false;
            continue;
        }
        if (inDouble) {
            if (ch === '\\') escape = true;
            else if (ch === '"') inDouble = false;
            continue;
        }
        if (inTemplate) {
            if (ch === '\\') escape = true;
            else if (ch === '`') inTemplate = false;
            continue;
        }
        if (ch === '/' && next === '/') {
            inLineComment = true;
            i++;
            continue;
        }
        if (ch === '/' && next === '*') {
            inBlockComment = true;
            i++;
            continue;
        }
        if (ch === "'") {
            inSingle = true;
            continue;
        }
        if (ch === '"') {
            inDouble = true;
            continue;
        }
        if (ch === '`') {
            inTemplate = true;
            continue;
        }
        if (ch === openChar) depth++;
        else if (ch === closeChar) {
            depth--;
            if (depth === 0) {
                return source.slice(idx, i + 1);
            }
        }
    }
    throw new Error(`Unbalanced ${openChar}${closeChar} for ${startToken}`);
}

function createFakeElement(tagName, attrs = {}, text = '') {
    const attrMap = new Map(Object.entries(attrs));
    const el = {
        nodeType: 1,
        tagName: String(tagName || 'DIV').toUpperCase(),
        style: {},
        classList: {
            add() {},
            remove() {},
            toggle() {},
            contains() { return false; }
        },
        childNodes: [],
        innerHTML: '',
        textContent: text,
        get innerText() { return this.textContent; },
        set innerText(v) { this.textContent = String(v ?? ''); },
        value: '',
        placeholder: attrs.placeholder || '',
        hasAttribute(name) { return attrMap.has(name); },
        getAttribute(name) { return attrMap.has(name) ? attrMap.get(name) : null; },
        setAttribute(name, val) { attrMap.set(name, String(val)); },
        get attributes() {
            return Array.from(attrMap.entries()).map(([name, value]) => ({ name, value }));
        },
        querySelector() { return null; },
        querySelectorAll() { return []; },
        closest() { return null; },
        appendChild(child) {
            this.childNodes.push(child);
            return child;
        }
    };
    if (text) {
        el.childNodes.push({
            nodeType: 3,
            textContent: text,
            nodeValue: text,
            parentElement: el
        });
    }
    return el;
}

function createI18nContext(initialLang = 'vi') {
    const embedded = {
        vi: readUtf8('i18n_vi.html').match(/<script[^>]*id="i18n-data-vi"[^>]*>([\s\S]*?)<\/script>/i)[1],
        en: readUtf8('i18n_en.html').match(/<script[^>]*id="i18n-data-en"[^>]*>([\s\S]*?)<\/script>/i)[1],
        fr: readUtf8('i18n_fr.html').match(/<script[^>]*id="i18n-data-fr"[^>]*>([\s\S]*?)<\/script>/i)[1]
    };
    const storage = new Map([['quickapp_language', initialLang]]);
    const dispatched = [];
    const context = {
        console,
        WeakMap,
        Set,
        Map,
        Object,
        Array,
        JSON,
        RegExp,
        Date,
        Math,
        Intl,
        Number,
        String,
        Boolean,
        Promise,
        setTimeout,
        clearTimeout,
        CustomEvent: function CustomEvent(type, init) {
            this.type = type;
            this.detail = init && init.detail;
        },
        localStorage: {
            getItem(k) { return storage.has(k) ? storage.get(k) : null; },
            setItem(k, v) { storage.set(k, String(v)); },
            removeItem(k) { storage.delete(k); }
        },
        sessionStorage: {
            getItem() { return null; },
            setItem() {},
            removeItem() {}
        },
        document: {
            readyState: 'loading',
            documentElement: createFakeElement('html'),
            addEventListener() {},
            getElementById(id) {
                const match = /^i18n-data-(vi|en|fr)$/.exec(id);
                if (match) {
                    return { id, textContent: embedded[match[1]] };
                }
                return null;
            },
            querySelector() { return null; },
            querySelectorAll() { return []; },
            createTreeWalker(root, _what, filter) {
                const nodes = [];
                function walk(node) {
                    if (!node || !Array.isArray(node.childNodes)) return;
                    for (const child of node.childNodes) {
                        if (child.nodeType === 3) {
                            const accepted = !filter || !filter.acceptNode || filter.acceptNode(child) === 1;
                            if (accepted) nodes.push(child);
                        } else if (child.nodeType === 1) {
                            walk(child);
                        }
                    }
                }
                walk(root);
                let idx = -1;
                return {
                    nextNode() {
                        idx++;
                        return idx < nodes.length ? nodes[idx] : null;
                    }
                };
            }
        },
        NodeFilter: {
            SHOW_TEXT: 4,
            FILTER_ACCEPT: 1,
            FILTER_REJECT: 2
        }
    };
    context.window = context;
    context.dispatchEvent = (ev) => dispatched.push(ev);
    context.dispatchedEvents = dispatched;

    let script = extractScriptFromHtml('js_module_i18n.html');
    script = script.replace(/\n\/\/ Tự động khởi tạo[\s\S]*$/, '\n');
    vm.createContext(context);
    vm.runInContext(script, context);
    return context;
}

test('all 6 i18n dictionary files stay in sync and cover all Dashboard Hub keys', () => {
    const dicts = {
        vi: JSON.parse(readUtf8('vi.json')),
        en: JSON.parse(readUtf8('en.json')),
        fr: JSON.parse(readUtf8('fr.json'))
    };
    const htmlDicts = {
        vi: parseEmbeddedI18nHtml('i18n_vi.html', 'vi'),
        en: parseEmbeddedI18nHtml('i18n_en.html', 'en'),
        fr: parseEmbeddedI18nHtml('i18n_fr.html', 'fr')
    };

    for (const lang of ['vi', 'en', 'fr']) {
        const jsonHubKeys = Object.keys(dicts[lang]).filter((k) => k.startsWith('hub_')).sort();
        const htmlHubKeys = Object.keys(htmlDicts[lang]).filter((k) => k.startsWith('hub_')).sort();
        assert.deepEqual(
            htmlHubKeys,
            jsonHubKeys,
            `i18n_${lang}.html hub_* keys drifted from ${lang}.json`
        );
        for (const k of jsonHubKeys) {
            assert.equal(
                htmlDicts[lang][k],
                dicts[lang][k],
                `i18n_${lang}.html[${k}] drifted from ${lang}.json[${k}]`
            );
        }
    }

    const viewHub = readUtf8('view_dashboard_hub.html');
    const authJs = readUtf8('js_module_auth.html');
    const referencedKeys = new Set();

    for (const m of viewHub.matchAll(/data-i18n(?:-[a-z]+)?="(hub_[^"]+)"/g)) {
        if (!m[1].endsWith('_')) referencedKeys.add(m[1]);
    }
    for (const m of authJs.matchAll(/hubTr_\(\s*'(hub_[^']+)'/g)) {
        if (!m[1].endsWith('_')) referencedKeys.add(m[1]);
    }
    for (const k of Object.keys(dicts.vi)) {
        if (k.startsWith('hub_')) referencedKeys.add(k);
    }

    assert.ok(referencedKeys.size >= 200, `Expected 200+ hub_* keys, got ${referencedKeys.size}`);

    for (const key of referencedKeys) {
        for (const lang of ['vi', 'en', 'fr']) {
            const val = dicts[lang][key];
            assert.equal(typeof val, 'string', `Missing ${key} in ${lang}.json`);
            assert.ok(val.trim().length > 0, `Empty value for ${key} in ${lang}.json`);
        }
    }

    const translatedChecks = [
        'hub_w_pos_title',
        'hub_w_fefo_title',
        'hub_w_attp_title',
        'hub_w_slow_title',
        'hub_w_cash_title',
        'hub_kpi_unavailable',
        'hub_kpi_empty',
        'hub_day_mon',
        'hub_cal_month_year',
        'hub_hero_greeting_hi',
        'hub_hero_platform_tagline'
    ];
    for (const key of translatedChecks) {
        assert.notEqual(dicts.fr[key], dicts.vi[key], `Expected French translation for ${key}`);
        assert.notEqual(dicts.en[key], dicts.vi[key], `Expected English translation for ${key}`);
    }
    assert.equal(dicts.fr.hub_day_mon, 'Lun');
    assert.equal(dicts.en.hub_day_mon, 'Mon');
});

test('i18n engine does not corrupt Vietnamese prose or data-i18n elements in fr mode', async () => {
    const ctx = createI18nContext('fr');
    await ctx.i18n.loadDictionaries();
    ctx.i18n.currentLang = 'fr';
    ctx.i18n.rebuildTranslationValueKeys();

    const bestSellerMsg = ctx.i18n.translateMessage('Sản phẩm bán chạy trong ngày');
    assert.equal(
        bestSellerMsg.includes('jours'),
        false,
        `Template {days}/{count} leaked into phrase without numbers: ${bestSellerMsg}`
    );

    const taglineMsg = ctx.i18n.translateMessage('Nền tảng quản trị bán hàng POS & vận hành doanh nghiệp');
    assert.equal(
        taglineMsg.includes('Nền tảng') && taglineMsg.includes('entreprises'),
        false,
        `Template {count} doanh nghiệp caused mixed VI/FR translation: ${taglineMsg}`
    );

    const root = createFakeElement('div');
    const monEl = createFakeElement('div', { 'data-i18n': 'hub_day_mon' }, 'Lun');
    root.appendChild(monEl);
    ctx.i18n.translateDynamicContent(root);
    assert.equal(monEl.childNodes[0].textContent, 'Lun');
});

test('Dashboard Hub greeting, KPIs, calendar, tasks, assignments, and all 21 widgets render cleanly in fr', async () => {
    const ctx = createI18nContext('fr');
    await ctx.i18n.loadDictionaries();
    ctx.i18n.currentLang = 'fr';
    ctx.i18n.rebuildTranslationValueKeys();
    // Simulate stale preferred_lang in localStorage; i18n.currentLang must win.
    ctx.localStorage.setItem('preferred_lang', 'vi');

    const elementMap = new Map();
    const origGetById = ctx.document.getElementById;
    ctx.document.getElementById = (id) => {
        const fromDict = origGetById(id);
        if (fromDict) return fromDict;
        if (!elementMap.has(id)) {
            elementMap.set(id, createFakeElement('div', { id }));
        }
        return elementMap.get(id);
    };

    const authSrc = readUtf8('js_module_auth.html');
    const greetingStart = authSrc.indexOf('const DASHBOARD_BUSINESS_GREETINGS =');
    const greetingEnd = authSrc.indexOf('window.initHubVisibilityGreetingObserver = initHubVisibilityGreetingObserver;');
    assert.ok(greetingStart !== -1 && greetingEnd > greetingStart);
    const greetingSlice = authSrc.slice(
        greetingStart,
        greetingEnd + 'window.initHubVisibilityGreetingObserver = initHubVisibilityGreetingObserver;'.length
    );

    const kpiStart = authSrc.indexOf('    let dashboardKpiRequestId = 0;');
    const kpiEnd = authSrc.indexOf('    function openDashboardHub(', kpiStart);
    assert.ok(kpiStart !== -1 && kpiEnd > kpiStart);
    const kpiSlice = authSrc.slice(kpiStart, kpiEnd);

    const extraPieces = [
        extractBalancedBlock(authSrc, 'function getStoredAssignments('),
        extractBalancedBlock(authSrc, 'function renderHubAssignments('),
        extractBalancedBlock(authSrc, 'function renderHubCalendar('),
        extractBalancedBlock(authSrc, 'function getStoredTasks('),
        extractBalancedBlock(authSrc, 'function renderHubTasks('),
        extractBalancedBlock(authSrc, 'function renderWidgetNotifications('),
        extractBalancedBlock(authSrc, 'function renderWidgetTodayTasks('),
        extractBalancedBlock(authSrc, 'function renderWidgetCalendarTimeline('),
        extractBalancedBlock(authSrc, 'function renderWidgetGaugesPerformance('),
        extractBalancedBlock(authSrc, 'function renderWidgetBoardMeeting('),
        extractBalancedBlock(authSrc, 'function renderWidgetQuickPos('),
        extractBalancedBlock(authSrc, 'function renderWidgetFefoExpiry('),
        extractBalancedBlock(authSrc, 'function renderWidgetMinMaxPO('),
        extractBalancedBlock(authSrc, 'function renderWidgetInventoryStock('),
        extractBalancedBlock(authSrc, 'function renderWidgetFoodSafetyFast('),
        extractBalancedBlock(authSrc, 'function renderWidgetLoungeHero('),
        extractBalancedBlock(authSrc, 'function renderWidgetFestiveWarehouse('),
        extractBalancedBlock(authSrc, 'function renderWidgetAssignments('),
        extractBalancedBlock(authSrc, 'function renderWidgetRevenueMini('),
        extractBalancedBlock(authSrc, 'function renderWidgetMarginMini('),
        extractBalancedBlock(authSrc, 'function renderWidgetTopProducts('),
        extractBalancedBlock(authSrc, 'function renderWidgetSlowStock('),
        extractBalancedBlock(authSrc, 'function renderWidgetBranchComparison('),
        extractBalancedBlock(authSrc, 'function renderWidgetCashFlow('),
        extractBalancedBlock(authSrc, 'function renderWidgetDailyPnL('),
        extractBalancedBlock(authSrc, 'function renderWidgetDetentionKPI('),
        extractBalancedBlock(authSrc, 'const DASHBOARD_AVAILABLE_WIDGETS =', '[', ']'),
        extractBalancedBlock(authSrc, 'const DASHBOARD_PRESETS =', '{', '}'),
        extractBalancedBlock(authSrc, 'function getLocalizedWidgetMeta_('),
        extractBalancedBlock(authSrc, 'function renderCustomizedDashboardWidgets(')
    ];

    Object.assign(ctx, {
        currentUser: { role: 'Admin', username: 'Admin', fullName: 'Administrator', branch: 'ALL' },
        getCurrentUserDisplayName: () => 'Administrator',
        getCurrentDashboardStoreFilter: () => 'ALL',
        getActiveStoreForTasks: () => 'ALL',
        getAllStoredTasks: () => [],
        getAccountDashboardWidgets: () => ctx.DASHBOARD_AVAILABLE_WIDGETS.map((w) => w.id),
        getActiveDashboardWidgetsConfig: () => ctx.DASHBOARD_PRESETS.all,
        renderWidgetContainer: (_cfg, bodyHtml) => bodyHtml,
        escapeHtml: (s) => String(s ?? ''),
        formatDateVN: (s) => String(s ?? ''),
        hubCalendarDate: new Date(2026, 10, 25),
        hubCalendarWeekOffset: 0,
        hubEventsData: [],
        hubTasksData: [],
        hubAssignmentsData: [],
        hubAssignEditMode: false,
        hubIsEditingAssignments: false
    });

    vm.runInContext(
        `${greetingSlice}\n${kpiSlice}\n${extraPieces.join('\n')}\nthis.DASHBOARD_PRESETS = DASHBOARD_PRESETS; this.DASHBOARD_AVAILABLE_WIDGETS = DASHBOARD_AVAILABLE_WIDGETS;`,
        ctx
    );

    const dailyGreeting = ctx.getDailyBusinessGreeting({ date: new Date(2026, 10, 25, 9, 0, 0) });
    assert.equal(dailyGreeting.lang, 'fr', `Expected French daily greeting even when localStorage.preferred_lang='vi', got: ${JSON.stringify(dailyGreeting)}`);
    assert.equal(dailyGreeting.period, 'morning');
    assert.ok(dailyGreeting.title && dailyGreeting.sub);

    const revKpiEl = createFakeElement('span', { 'data-dashboard-kpi': 'revenueTrend', 'data-kpi-path': 'todayRevenue' });
    const marginKpiEl = createFakeElement('span', { 'data-dashboard-kpi': 'grossMargin', 'data-kpi-path': 'marginPercent' });
    const slowKpiEl = createFakeElement('span', { 'data-dashboard-kpi': 'slowInventory', 'data-kpi-path': 'count' });
    const bestListEl = createFakeElement('div', { 'data-dashboard-kpi-list': 'bestSellers', 'data-kpi-path': 'items' });
    [revKpiEl, marginKpiEl, slowKpiEl, bestListEl].forEach((node) => {
        node.replaceChildren = function () { this.childNodes = []; };
    });
    ctx.document.querySelectorAll = (sel) => {
        if (sel === '[data-dashboard-kpi]') return [revKpiEl, marginKpiEl, slowKpiEl];
        if (sel === '[data-dashboard-kpi-list]') return [bestListEl];
        return [];
    };

    ctx.applyDashboardKpis_({
        success: true,
        kpis: {
            revenueTrend: { status: 'unavailable' },
            grossMargin: { status: 'empty' },
            bestSellers: { status: 'ready', value: { items: [] } },
            slowInventory: { status: 'loading' },
            warehouseBalance: { status: 'ready', value: [] },
            notifications: { status: 'ready', value: {} },
            stockMaster: { status: 'unavailable' },
            pos: { status: 'unavailable' },
            expiryControl: { status: 'unavailable' },
            foodSafety: { status: 'unavailable' },
            minMaxStock: { status: 'unavailable' },
            cashBook: { status: 'unavailable' },
            taxReport: { status: 'unavailable' }
        }
    });

    const loggedErrors = [];
    ctx.console = {
        ...console,
        warn: (...args) => loggedErrors.push(args.map(String).join(' ')),
        error: (...args) => loggedErrors.push(args.map(String).join(' '))
    };
    ctx.renderCustomizedDashboardWidgets();
    ctx.renderHubCalendar();
    ctx.renderHubTasks();
    ctx.renderHubAssignments();
    assert.deepEqual(loggedErrors, [], `Unexpected console errors during dashboard render: ${loggedErrors.join(' | ')}`);

    const gridEl = ctx.document.getElementById('hubDynamicWidgetContainer');
    const calMonthEl = ctx.document.getElementById('hubCalendarMonthYear');
    const calStripEl = ctx.document.getElementById('hubCalendarWeekStrip');
    const calEventsEl = ctx.document.getElementById('hubCalendarEventsList');
    const tasksContainerEl = ctx.document.getElementById('hubTasksContainer');
    const assignContainerEl = ctx.document.getElementById('hubAssignmentsContainer');

    const now = new Date();
    const dayOfWeek = now.getDay();
    const monday = new Date(now.getTime() + (dayOfWeek === 0 ? -6 : 1 - dayOfWeek) * 86400000);
    const expectedCalHeader = ctx.i18n.t('hub_cal_month_year', { m: monday.getMonth() + 1, y: monday.getFullYear() });
    const calendarCombined = `${calMonthEl.textContent}\n${calStripEl.innerHTML}\n${calEventsEl.innerHTML}`;
    assert.equal(calMonthEl.textContent, expectedCalHeader);
    assert.equal(calMonthEl.textContent.includes('Tháng'), false);
    for (const frDay of ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim']) {
        assert.ok(calStripEl.innerHTML.includes(frDay), `Missing French weekday ${frDay} in calendar`);
    }

    assert.ok(gridEl.innerHTML.length > 500, 'Expected customized dashboard grid HTML to be rendered');
    assert.ok(tasksContainerEl.innerHTML.length > 20, 'Expected hubTasksContainer HTML to be rendered');
    assert.ok(assignContainerEl.innerHTML.length > 20, 'Expected hubAssignmentsContainer HTML to be rendered');

    const combinedOutput = [
        gridEl.innerHTML,
        calendarCombined,
        tasksContainerEl.innerHTML,
        assignContainerEl.innerHTML,
        ...Array.from(elementMap.values()).map((el) => `${el.textContent || ''}\n${el.innerHTML || ''}`)
    ].join('\n');

    const forbiddenVietnameseLeaks = [
        'Chưa khả dụng',
        'Chưa có dữ liệu',
        'Thu Ngân & Bán Lẻ POS',
        'Kiểm Soát HSD',
        'Sổ Kiểm Thực',
        'Hàng Chậm Luân Chuyển',
        'Sổ Quỹ Tiền Mặt',
        'Cận date',
        'Mở Quầy POS',
        'Tạo Bill Mới',
        'Biên Lợi Nhuận',
        'Chưa có lịch họp',
        'Chưa có sự kiện được ghi nhận',
        'Chưa có công việc nào',
        'Tháng 11 / 2026'
    ];
    for (const leak of forbiddenVietnameseLeaks) {
        assert.equal(
            combinedOutput.includes(leak),
            false,
            `Found untranslated Vietnamese leak in French Dashboard output: "${leak}"`
        );
    }

    assert.equal(revKpiEl.textContent, ctx.i18n.t('hub_kpi_unavailable'));
    assert.equal(marginKpiEl.textContent, ctx.i18n.t('hub_kpi_empty'));
    assert.equal(slowKpiEl.textContent, ctx.i18n.t('hub_kpi_loading'));
    assert.equal(bestListEl.textContent, ctx.i18n.t('hub_kpi_empty_today'));
    assert.equal(revKpiEl.textContent.includes('Chưa'), false);
    assert.equal(marginKpiEl.textContent.includes('Chưa'), false);
});
