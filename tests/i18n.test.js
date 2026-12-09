const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const languages = ['vi', 'en', 'fr'];

function readDictionary(language) {
    const source = fs.readFileSync(path.join(root, `i18n_${language}.html`), 'utf8');
    const match = source.match(new RegExp(
        `^\\s*<script type="application/json" id="i18n-data-${language}">\\s*([\\s\\S]*?)\\s*</script>\\s*$`
    ));
    assert.ok(match, `${language} dictionary must be a standalone JSON script`);
    return JSON.parse(match[1]);
}

function sourceValueKey(dictionaries, key) {
    const sourceValue = dictionaries.vi[key];
    return Object.keys(dictionaries.vi).find(candidate => dictionaries.vi[candidate] === sourceValue) || key;
}

function getStaticUiTextValues(fileName) {
    const source = fs.readFileSync(path.join(root, fileName), 'utf8')
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/\sdata-i18n(?:-(?:html|placeholder|title|aria))?=["'][^"']*["']/g, '')
        .replace(/<(?:style|script)\b[^>]*>[\s\S]*?<\/(?:style|script)>/gi, '');
    const values = new Set();
    const decodeHtml = value => value
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&bull;/g, '•')
        .replace(/&rarr;/g, '→')
        .replace(/&nbsp;/g, ' ')
        .replace(/&#(\d+);/g, (_match, code) => String.fromCodePoint(Number(code)));

    for (const match of source.matchAll(/\b(?:placeholder|title|aria-label|alt)="([^"]*)"/g)) {
        values.add(decodeHtml(match[1]).replace(/\s+/g, ' ').trim());
    }
    for (const match of source.matchAll(/>([^<>]+)</g)) {
        values.add(decodeHtml(match[1]).replace(/\s+/g, ' ').trim());
    }
    return [...values].filter(value => /[A-Za-z\u00c0-\u024f]/.test(value));
}

function createElement(attributes = {}) {
    const values = new Map(Object.entries(attributes));
    return {
        nodeType: 1,
        tagName: 'DIV',
        childNodes: [],
        attributes: values,
        className: '',
        textContent: '',
        querySelectorAllCalls: 0,
        parentElement: null,
        placeholder: '',
        getAttribute(name) {
            return values.has(name) ? values.get(name) : null;
        },
        hasAttribute(name) {
            return values.has(name);
        },
        setAttribute(name, value) {
            values.set(name, value);
            if (name === 'placeholder') this.placeholder = value;
        },
        appendChild(node) {
            node.parentElement = this;
            this.childNodes.push(node);
            return node;
        },
        matches(selector) {
            const match = selector.match(/^\[([^\]]+)\]$/);
            return Boolean(match && this.hasAttribute(match[1]));
        },
        querySelectorAll(selector) {
            this.querySelectorAllCalls += 1;
            const match = selector.match(/^\[([^\]]+)\]$/);
            if (!match) return [];
            const matches = [];
            const visit = element => {
                if (element.nodeType === 1 && element.hasAttribute(match[1])) matches.push(element);
                (element.childNodes || []).forEach(visit);
            };
            (this.childNodes || []).forEach(visit);
            return matches;
        },
        closest() {
            return null;
        }
    };
}

function createTextNode(value) {
    return { nodeType: 3, nodeValue: value, parentElement: null };
}

function createI18nHarness(dictionaries, elements) {
    const storage = new Map();
    const flags = Object.fromEntries(languages.map(language => [
        `login-flag-${language}`,
        createElement()
    ]));
    const scriptTags = Object.fromEntries(languages.map(language => [
        `i18n-data-${language}`,
        { textContent: JSON.stringify(dictionaries[language]) }
    ]));
    const body = createElement();
    elements.forEach(element => body.appendChild(element));
    const document = {
        nodeType: 9,
        body,
        readyState: 'loading',
        addEventListener() {},
        getElementById(id) {
            return scriptTags[id] || flags[id] || null;
        },
        querySelectorAll(selector) {
            return body.querySelectorAll(selector).concat(
                body.matches(selector) ? [body] : []
            );
        }
    };
    const window = {
        addEventListener() {},
        dispatchEvent() {}
    };
    class TestMutationObserver {
        static latest;
        constructor(callback) {
            this.callback = callback;
            TestMutationObserver.latest = this;
        }
        observe() {}
    }
    const localStorage = {
        getItem(key) {
            return storage.has(key) ? storage.get(key) : null;
        },
        setItem(key, value) {
            storage.set(key, String(value));
        },
        removeItem(key) {
            storage.delete(key);
        }
    };
    const context = vm.createContext({
        document,
        window,
        localStorage,
        MutationObserver: TestMutationObserver,
        CustomEvent: class CustomEvent {
            constructor(type, options) {
                this.type = type;
                this.detail = options.detail;
            }
        },
        console: { log() {}, warn() {}, error() {} },
        setTimeout,
        clearTimeout
    });
    const source = fs.readFileSync(path.join(root, 'js_module_i18n.html'), 'utf8');
    const script = source.match(/<script>([\s\S]*)<\/script>/)[1];
    vm.runInContext(`${script}\nglobalThis.testI18n = i18n;`, context);
    return { i18n: context.testI18n, flags, body, window, MutationObserver: TestMutationObserver };
}

function createLoginOptionsHarness(dictionaries, response) {
    const listeners = new Map();
    const select = {
        disabled: true,
        options: [],
        replaceChildren(...options) {
            this.options = options;
        },
        add(option) {
            this.options.push(option);
        }
    };
    const status = { textContent: '' };
    const context = vm.createContext({
        document: {
            getElementById(id) {
                return id === 'loginUser' ? select : id === 'loginUserStatus' ? status : null;
            }
        },
        window: {
            addEventListener(type, listener) {
                listeners.set(type, listener);
            }
        },
        Option: class Option {
            constructor(text, value) {
                this.text = text;
                this.value = value;
            }
        },
        i18n: {
            currentLang: 'vi',
            t(key, params = {}) {
                return Object.entries(params).reduce(
                    (text, [name, value]) => text.replaceAll(`{${name}}`, value),
                    dictionaries[this.currentLang][key] || key
                );
            }
        },
        google: {
            script: {
                run: {
                    withSuccessHandler(handler) {
                        this.onSuccess = handler;
                        return this;
                    },
                    withFailureHandler(handler) {
                        this.onFailure = handler;
                        return this;
                    },
                    getQuickappTenantModeStatus() { this.onSuccess(false); },
                    getLoginUserOptions() {
                        if (response.error) {
                            this.onFailure(response.error);
                        } else {
                            this.onSuccess(response.usernames);
                        }
                    }
                }
            }
        },
        console: { error() {} }
    });
    const auth = fs.readFileSync(path.join(root, 'js_module_auth.html'), 'utf8');
    const start = auth.indexOf('function loginText(');
    const end = auth.indexOf('function doLogin()', start);
    assert.ok(start >= 0 && end > start, 'login option functions should be present');
    vm.runInContext(auth.slice(start, end), context);
    context.loadLoginUserOptions();

    return {
        select,
        status,
        setLanguage(language) {
            context.i18n.currentLang = language;
            listeners.get('i18n:changed')();
        }
    };
}

test('all embedded dictionaries parse and cover the login and mobile UI keys', () => {
    const dictionaries = Object.fromEntries(languages.map(language => [
        language,
        readDictionary(language)
    ]));
    const updatedVietnameseHubLabels = {
        hub_employees: 'Quản Lý Nhân Sự & Phân Quyền ERP',
        hub_sales: 'Quản Lý Hàng Bán & Công Nợ AR',
        hub_purchase: 'Quản Lý Mua Hàng & Công Nợ AP',
        hub_warehouse: 'Nghiệp vụ Quản Lý Kho & Vận Hành',
        hub_accounting: 'Nghiệp vụ Tài Chính & Thu Chi',
        hub_reports: 'Trung Tâm Báo Cáo & Phân Tích',
        hub_promotions: 'Nghiệp vụ Khuyến Mãi & Marketing',
        hub_settings: 'Quản Trị Hệ Thống & Cài Đặt'
    };
    const vietnameseFallback = JSON.parse(fs.readFileSync(path.join(root, 'vi.json'), 'utf8'));
    const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

    for (const [key, value] of Object.entries(updatedVietnameseHubLabels)) {
        assert.equal(dictionaries.vi[key], value, `i18n_vi.html has an incorrect ${key} label`);
        assert.equal(vietnameseFallback[key], value, `vi.json has an incorrect ${key} label`);
    }

    for (const language of languages) {
        assert.ok(Object.keys(dictionaries[language]).length > 2500);
        const includeHelper = language === 'vi' ? 'include' : 'lazyInclude';
        assert.match(index, new RegExp(`<\\?!= ${includeHelper}\\('i18n_${language}'\\); \\?>`));
        assert.doesNotMatch(
            index,
            new RegExp(`<script type="application/json" id="i18n-data-${language}">\\s*<\\?!= (?:lazyInclude|include)`)
        );
        const fallback = JSON.parse(fs.readFileSync(path.join(root, `${language}.json`), 'utf8'));
        for (const key of Object.keys(dictionaries[language]).filter(key =>
            /^(?:rpos_|wh_|auth_|purchase_|backend_|backend_ui_|reports_ui_|warehouse_ui_|expiry_ui_|hub_static_|movement_ui_|pos_ui_|sales_ui_)/.test(key)
        )) {
            assert.equal(fallback[key], dictionaries[language][key], `${language}.json is missing ${key}`);
        }
        assert.deepEqual(
            fallback.festive_view_labels,
            dictionaries[language].festive_view_labels,
            `${language}.json is missing Festive view labels`
        );
    }

    assert.deepEqual(
        Object.keys(dictionaries.en).sort(),
        Object.keys(dictionaries.vi).sort()
    );
    assert.deepEqual(
        Object.keys(dictionaries.fr).sort(),
        Object.keys(dictionaries.vi).sort()
    );

    const markup = ['view_auth.html', 'layout_mobile.html']
        .map(file => fs.readFileSync(path.join(root, file), 'utf8'))
        .join('\n');
    const keys = [...markup.matchAll(/data-i18n(?:-(?:html|placeholder|title|aria))?="([^"]+)"/g)]
        .map(match => match[1]);

    for (const language of languages) {
        for (const key of keys) {
            assert.equal(typeof dictionaries[language][key], 'string', `${language} is missing ${key}`);
            assert.notEqual(dictionaries[language][key], key, `${language} has an untranslated ${key}`);
        }
    }
});

test('Retail POS campaign and customer states plus customer groups have translations', () => {
    const keys = [
        'rpos_ui_voucher_backend_required',
        'rpos_ui_voucher_loading',
        'rpos_ui_voucher_load_error',
        'rpos_ui_voucher_empty',
        'rpos_ui_voucher_max_discount',
        'rpos_ui_customer_code',
        'rpos_ui_customer_phone_label',
        'rpos_ui_customer_generic',
        'rpos_ui_walk_in_customer',
        'rpos_ui_walk_in_at_counter',
        'rpos_ui_customer_not_found',
        'rpos_ui_customer_list_invalid',
        'rpos_ui_customer_connect_error',
        'rpos_ui_customer_backend_unavailable',
        'sales_customer_group',
        'sales_customer_group_all',
        'sales_customer_group_none',
        'sales_customer_grouped_header',
        'sales_customer_grouped_label'
    ];
    const dictionaries = Object.fromEntries(languages.map(language => [language, readDictionary(language)]));
    for (const language of languages) {
        for (const key of keys) {
            assert.equal(typeof dictionaries[language][key], 'string', `${language} is missing ${key}`);
            assert.notEqual(dictionaries[language][key], key, `${language} has an untranslated ${key}`);
        }
    }
});

test('requested HR, Lounge, and Movement Journal labels translate in all languages', () => {
    const keys = [
        'quan_ly_nhan_su_va_phan_quyen_erp',
        'hr_erp_access_subtitle',
        'phan_ca_lam_viec',
        'doanh_so_kpi',
        'cap_quyen_rbac',
        'doi_mk_bao_mat',
        '5_quy_trinh_lounge_sop_van_hanh',
        '6_recipe_cong_thuc_dinh_luong',
        'festive_movement_journal_form_title',
        'festive_analytics_hamper_revenue_status',
        'festive_analytics_hamper_revenue_status_desc',
        'festive_ui_reservation_title',
        'festive_ui_reservation_subtitle',
        'festive_ui_reservation_total_value',
        'festive_ui_reservation_total_value_description',
        'festive_ui_reservation_allocated_value',
        'festive_ui_reservation_allocated_value_description',
        'festive_ui_reservation_pending_value',
        'festive_ui_reservation_pending_value_description',
        'festive_ui_reservation_shipped_value',
        'festive_ui_reservation_shipped_value_description'
    ];
    const employeeMarkup = fs.readFileSync(path.join(root, 'modal_employee.html'), 'utf8');
    const loungeScript = fs.readFileSync(path.join(root, 'js_module_lounge.html'), 'utf8');
    const movementMarkup = fs.readFileSync(path.join(root, 'view_festive_warehouse.html'), 'utf8');
    const loungeTitleKeys = [
        '1_menu_lounge_bakery',
        '2_pos_lounge_ban_hang_quay',
        '3_movement_lounge_kho_nvl',
        '4_so_3_buoc_kiem_thuc_attp',
        '5_quy_trinh_lounge_sop_van_hanh',
        '6_recipe_cong_thuc_dinh_luong'
    ];

    for (const language of languages) {
        const dictionary = readDictionary(language);
        const fallback = JSON.parse(fs.readFileSync(path.join(root, `${language}.json`), 'utf8'));
        for (const key of keys) {
            assert.equal(typeof dictionary[key], 'string', `${language} is missing ${key}`);
            assert.ok(dictionary[key].trim(), `${language} has an empty ${key}`);
            assert.equal(fallback[key], dictionary[key], `${language}.json is out of sync for ${key}`);
        }
        for (const key of loungeTitleKeys) {
            assert.equal(typeof dictionary[key], 'string', `${language} is missing Lounge title ${key}`);
            assert.ok(dictionary[key].trim(), `${language} has an empty Lounge title ${key}`);
        }
    }

    for (const key of [
        'quan_ly_nhan_su_va_phan_quyen_erp',
        'hr_erp_access_subtitle',
        'emp_ws_tab_shifts',
        'emp_ws_tab_sales',
        'emp_ws_tab_roles',
        'emp_ws_tab_security'
    ]) {
        assert.match(employeeMarkup, new RegExp(`data-i18n="${key}"`));
    }
    for (const key of loungeTitleKeys) {
        assert.match(loungeScript, new RegExp(`key: '${key}'`));
    }
    assert.match(loungeScript, /window\.addEventListener\(evt, refreshLoungeTranslations\)/);
    assert.match(movementMarkup, /id="festiveMJFormTitle"[^>]*data-i18n="festive_movement_journal_form_title"/);
    for (const key of [
        'festive_analytics_hamper_revenue_status',
        'festive_analytics_hamper_revenue_status_desc',
        'festive_analytics_open',
        'festive_ui_reservation_title',
        'festive_ui_reservation_subtitle',
        'festive_ui_reservation_total_value',
        'festive_ui_reservation_total_value_description',
        'festive_ui_reservation_allocated_value',
        'festive_ui_reservation_allocated_value_description',
        'festive_ui_reservation_pending_value',
        'festive_ui_reservation_pending_value_description',
        'festive_ui_reservation_shipped_value',
        'festive_ui_reservation_shipped_value_description'
    ]) {
        assert.match(movementMarkup, new RegExp(`data-i18n="${key}"`));
    }
});

test('literal translation tokens in the requested screens resolve in every language', () => {
    const files = [
        'view_dashboard_hub.html',
        'view_pos.html',
        'view_retail_pos.html',
        'view_movement.html',
        'modal_detention.html',
        'js_module_pos.html',
        'js_module_retail_pos.html',
        'js_module_movement.html',
        'js_module_detention.html',
        'js_core.html'
    ];
    const keys = new Set(files.flatMap(file => [
        ...fs.readFileSync(path.join(root, file), 'utf8')
            .matchAll(/i18n\.t\(\s*['"]([^'"]+)['"]\s*\)/g)
    ].map(match => match[1])));
    const lookup = (dictionary, key) => key.split('.').reduce(
        (value, part) => value && value[part],
        dictionary
    );

    for (const language of languages) {
        const dictionary = readDictionary(language);
        for (const key of keys) {
            assert.equal(typeof lookup(dictionary, key), 'string', `${language} is missing ${key}`);
        }
    }
});

test('French zero-currency label resolves for Retail POS and quote totals', async () => {
    const dictionaries = Object.fromEntries(languages.map(language => [
        language,
        readDictionary(language)
    ]));
    const frenchFallback = JSON.parse(fs.readFileSync(path.join(root, 'fr.json'), 'utf8'));
    const { i18n } = createI18nHarness(dictionaries, []);
    await i18n.init();
    i18n.setLanguage('fr');

    assert.equal(dictionaries.fr.festive_view_labels.currency_zero, '0 ₫');
    assert.equal(frenchFallback.festive_view_labels.currency_zero, '0 ₫');
    assert.equal(i18n.t('festive_view_labels.currency_zero'), '0 ₫');
});

test('all UI translation attributes and literal translation calls resolve in every language', () => {
    const files = fs.readdirSync(root).filter(file =>
        /^(?:view|modal|js_module(?!_i18n))_.+\.html$/.test(file) ||
        ['js_core.html', 'layout_mobile.html'].includes(file)
    );
    const lookup = (dictionary, key) => key.split('.').reduce(
        (value, part) => value && value[part],
        dictionary
    );
    const keys = new Set();
    const keyFiles = new Map();
    const addKey = (key, file) => {
        keys.add(key);
        const filesForKey = keyFiles.get(key) || [];
        filesForKey.push(file);
        keyFiles.set(key, filesForKey);
    };

    for (const file of files) {
        const source = fs.readFileSync(path.join(root, file), 'utf8')
            .replace(/<!--[\s\S]*?-->|\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
        for (const match of source.matchAll(/data-i18n(?:-(?:html|placeholder|title|aria))?=["']([^"']+)["']/g)) {
            if (!match[1].includes('${')) addKey(match[1], file);
        }
        for (const match of source.matchAll(/(?<!["'])(?:i18n\.t|festiveT|warehouseVoucherT)\(\s*(['"])([^'"]+)\1(?=\s*[,\)])/g)) {
            addKey(match[2], file);
        }
    }

    const missing = [];
    for (const language of languages) {
        const dictionary = readDictionary(language);
        for (const key of keys) {
            const value = lookup(dictionary, key);
            if (typeof value !== 'string' || value === key) {
                missing.push(`${language}: ${key} (${keyFiles.get(key).join(', ')})`);
            }
        }
    }
    assert.deepEqual(missing, [], `Missing UI translations:\n${missing.join('\n')}`);
});

test('Vietnamese report card tags resolve instead of showing translation keys', async () => {
    const dictionary = readDictionary('vi');
    const fallback = JSON.parse(fs.readFileSync(path.join(root, 'vi.json'), 'utf8'));
    const { i18n } = createI18nHarness(
        Object.fromEntries(languages.map(language => [language, readDictionary(language)])),
        []
    );
    const tags = {
        sales_report: 'Báo cáo ERP',
        export_center: 'EXCEL / XML'
    };

    await i18n.init();
    i18n.setLanguage('vi');

    for (const [card, expected] of Object.entries(tags)) {
        const key = `hubModules.reports.cards.${card}.tag`;
        assert.equal(dictionary.hubModules.reports.cards[card].tag, expected);
        assert.equal(fallback.hubModules.reports.cards[card].tag, expected);
        assert.equal(i18n.t(key), expected);
    }
});

test('all dynamic module headers and card labels have translations in every supported language', async () => {
    const dictionaries = Object.fromEntries(languages.map(language => [
        language,
        readDictionary(language)
    ]));
    const source = fs.readFileSync(path.join(root, 'js_module_auth.html'), 'utf8');
    const configStart = source.indexOf('const HUB_MODULES_CONFIG = {');
    const configEnd = source.indexOf('function getPosActionAccess', configStart);
    assert.notEqual(configStart, -1);
    assert.notEqual(configEnd, -1);
    const config = source.slice(configStart, configEnd);
    const moduleMatches = [...config.matchAll(/^        (\w+): \{\r?\n            id: '([^']+)'/gm)];
    const modules = moduleMatches.map((match, index) => {
        const block = config.slice(match.index, moduleMatches[index + 1]?.index ?? config.length);
        const metadata = Object.fromEntries(
            [...block.matchAll(/^\s{12}(title|subtitle|badge|actionText): '([^']*)'/gm)]
                .map(item => [item[1], item[2]])
        );
        const cards = [...block.matchAll(
            /\{ id: '([^']+)', title: '([^']+)', desc: '([^']+)'([^}\r\n]*?)\}/g
        )].map(card => ({
            id: card[1],
            title: card[2],
            desc: card[3],
            tag: card[4].match(/tag: '([^']+)'/)?.[1]
        }));
        return { id: match[2], metadata, cards };
    });

    assert.equal(modules.length, 8);
    assert.equal(modules.reduce((total, module) => total + module.cards.length, 0), 78);

    for (const language of languages) {
        const dictionary = dictionaries[language];
        for (const module of modules) {
            const translatedModule = dictionary.hubModules[module.id];
            for (const field of ['title', 'subtitle', 'badge', 'actionText']) {
                const value = translatedModule?.[field] || module.metadata[field] ||
                    (field === 'actionText' ? 'Tổng quan nghiệp vụ' : '');
                assert.equal(typeof value, 'string', `${language} is missing ${module.id}.${field}`);
                assert.notEqual(value, '', `${language} has an empty ${module.id}.${field}`);
                if (language !== 'vi') {
                    assert.equal(typeof translatedModule?.[field], 'string', `${language} has no translation for ${module.id}.${field}`);
                    assert.notEqual(translatedModule[field], '', `${language} has an empty translation for ${module.id}.${field}`);
                }
            }
            for (const card of module.cards) {
                const translatedCard = translatedModule?.cards?.[card.id];
                for (const [field, fallback] of [['title', card.title], ['desc', card.desc]]) {
                    const value = translatedCard?.[field] || fallback;
                    assert.equal(typeof value, 'string', `${language} is missing ${module.id}.${card.id}.${field}`);
                    assert.notEqual(value, '', `${language} has an empty ${module.id}.${card.id}.${field}`);
                    if (language !== 'vi') {
                        assert.equal(typeof translatedCard?.[field], 'string', `${language} has no translation for ${module.id}.${card.id}.${field}`);
                        assert.notEqual(translatedCard[field], '', `${language} has an empty translation for ${module.id}.${card.id}.${field}`);
                    }
                }
                if (card.tag) {
                    const value = translatedCard?.tag || card.tag;
                    assert.equal(typeof value, 'string', `${language} is missing the ${module.id}.${card.id} badge`);
                    assert.notEqual(value, '', `${language} has an empty ${module.id}.${card.id} badge`);
                    if (language !== 'vi') {
                        assert.equal(typeof translatedCard?.tag, 'string', `${language} has no translation for ${module.id}.${card.id} badge`);
                        assert.notEqual(translatedCard.tag, '', `${language} has an empty translation for ${module.id}.${card.id} badge`);
                    }
                }
            }
        }

        assert.equal(typeof dictionary.hubFunctionCount, 'string', `${language} is missing the module count format`);
        for (const filter of ['label', 'all', 'erp', 'finance', 'tax', 'export']) {
            assert.equal(typeof dictionary.hubReportFilters?.[filter], 'string', `${language} is missing the ${filter} report filter`);
        }
    }

    const { i18n } = createI18nHarness(dictionaries, []);
    await i18n.init();
    assert.ok(!i18n.getAllKeys().includes('hubModules'));
    assert.ok(!i18n.getAllKeys().includes('hubReportFilters'));
    i18n.setLanguage('en');
    assert.equal(
        i18n.t('hubModules.sales.cards.pos.title'),
        dictionaries.en.hubModules.sales.cards.pos.title
    );
    i18n.setLanguage('fr');
    assert.equal(
        i18n.t('hubModules.inventory.cards.stock_in.desc'),
        dictionaries.fr.hubModules.inventory.cards.stock_in.desc
    );
});

test('license administration and Lounge recipe labels are localized in every language', async () => {
    const dictionaries = Object.fromEntries(languages.map(language => [
        language,
        readDictionary(language)
    ]));
    const loungeSource = fs.readFileSync(path.join(root, 'js_module_lounge.html'), 'utf8');
    const recipeKeys = new Set([
        'recipe_categories',
        'recipe_prep_time_placeholder',
        'recipe_yield_placeholder',
        'recipe_previous_page',
        'recipe_next_page',
        'recipe_quantity'
    ]);
    for (const match of loungeSource.matchAll(/loungeRecipeText\(\s*['"]([^'"]+)['"]/g)) {
        recipeKeys.add(match[1]);
    }
    assert.ok(recipeKeys.size >= 21);
    for (const language of languages) {
        const dictionary = dictionaries[language];
        assert.equal(typeof dictionary.screen_ui?.license_admin?.title, 'string', `${language} is missing the license administration title`);
        assert.equal(typeof dictionary.screen_ui?.lounge_bom?.request_inventory, 'string', `${language} is missing the Lounge inventory action label`);
        assert.equal(typeof dictionary.hubModules?.settings?.cards?.license_admin?.title, 'string', `${language} is missing the license module card title`);
        for (const key of recipeKeys) {
            assert.equal(typeof dictionary[key], 'string', `${language} is missing ${key}`);
            assert.notEqual(dictionary[key], '', `${language} has an empty ${key}`);
        }

        const fallback = JSON.parse(fs.readFileSync(path.join(root, `${language}.json`), 'utf8'));
        assert.deepEqual(fallback.screen_ui.license_admin, dictionary.screen_ui.license_admin, `${language}.json license translations are out of sync`);
        assert.deepEqual(fallback.screen_ui.lounge_bom, dictionary.screen_ui.lounge_bom, `${language}.json Lounge translations are out of sync`);
        assert.deepEqual(fallback.hubModules.settings.cards.license_admin, dictionary.hubModules.settings.cards.license_admin, `${language}.json license module card is out of sync`);
        for (const key of recipeKeys) {
            assert.equal(fallback[key], dictionary[key], `${language}.json is out of sync for ${key}`);
        }
    }

    const licenseTitle = createElement();
    licenseTitle.appendChild(createTextNode('Quản lý giấy phép và bản quyền'));
    const licenseStatus = createElement();
    licenseStatus.appendChild(createTextNode('Đang hoạt động'));
    const expiryLabel = createElement();
    expiryLabel.appendChild(createTextNode('Hết hạn ngày: 04/12/2026'));
    const loungeSearch = createElement({ placeholder: 'Tìm món trong Lounge...' });
    loungeSearch.placeholder = 'Tìm món trong Lounge...';
    const { i18n } = createI18nHarness(dictionaries, [
        licenseTitle,
        licenseStatus,
        expiryLabel,
        loungeSearch
    ]);
    await i18n.init();
    assert.equal(licenseTitle.childNodes[0].nodeValue, dictionaries.vi.screen_ui.license_admin.title);
    assert.equal(loungeSearch.placeholder, dictionaries.vi.screen_ui.lounge_bom.menu_search_placeholder);
    for (const language of ['en', 'fr']) {
        i18n.setLanguage(language);
        assert.equal(licenseTitle.childNodes[0].nodeValue, dictionaries[language].screen_ui.license_admin.title);
        assert.equal(licenseStatus.childNodes[0].nodeValue, dictionaries[language].screen_ui.license_admin.active_status);
        assert.equal(expiryLabel.childNodes[0].nodeValue, dictionaries[language].screen_ui.license_admin.expiry_date.replace('{date}', '04/12/2026'));
        assert.equal(loungeSearch.placeholder, dictionaries[language].screen_ui.lounge_bom.menu_search_placeholder);
        assert.equal(
            i18n.translateMessage('Quản lý giấy phép và bản quyền'),
            dictionaries[language].screen_ui.license_admin.title
        );
        assert.equal(
            i18n.translateMessage('Đang hoạt động'),
            dictionaries[language].screen_ui.license_admin.active_status
        );
        assert.equal(
            i18n.translateMessage('Hết hạn ngày: 04/12/2026'),
            dictionaries[language].screen_ui.license_admin.expiry_date.replace('{date}', '04/12/2026')
        );
        assert.equal(
            i18n.translateMessage('3 ngày'),
            dictionaries[language].screen_ui.license_admin.days_remaining.replace('{count}', '3')
        );
        assert.equal(
            i18n.translateMessage('Tìm món trong Lounge...'),
            dictionaries[language].screen_ui.lounge_bom.menu_search_placeholder
        );
        assert.equal(
            i18n.translateMessage('Yêu Cầu Nhập Kho Nguyên Liệu'),
            dictionaries[language].screen_ui.lounge_bom.request_inventory
        );
        assert.equal(
            i18n.t('recipe_categories'),
            dictionaries[language].recipe_categories
        );
        assert.equal(
            i18n.t('hubModules.settings.cards.license_admin.title'),
            dictionaries[language].hubModules.settings.cards.license_admin.title
        );
    }
});

test('changing language updates login labels, placeholders, and active flag', async () => {
    const dictionaries = Object.fromEntries(languages.map(language => [
        language,
        readDictionary(language)
    ]));
    const loginTitle = createElement({ 'data-i18n': 'dang_nhap' });
    const tagline = createElement({ 'data-i18n': 'he_thong_phan_phoi' });
    const loginSubtitle = createElement({ 'data-i18n': 'nhap_tai_khoan_de_bat_dau' });
    const password = createElement({ 'data-i18n-placeholder': 'nhap_mat_khau' });
    const loginButton = createElement({ 'data-i18n': 'truy_cap_he_thong' });
    const elements = [loginTitle, tagline, loginSubtitle, password, loginButton];
    const { i18n, flags } = createI18nHarness(dictionaries, elements);

    await i18n.init();
    assert.equal(loginTitle.textContent, dictionaries.vi.dang_nhap);
    assert.equal(password.placeholder, dictionaries.vi.nhap_mat_khau);

    i18n.setLanguage('en');
    assert.equal(loginTitle.textContent, dictionaries.en.dang_nhap);
    assert.equal(tagline.textContent, dictionaries.en.he_thong_phan_phoi);
    assert.equal(loginSubtitle.textContent, dictionaries.en.nhap_tai_khoan_de_bat_dau);
    assert.equal(password.placeholder, dictionaries.en.nhap_mat_khau);
    assert.equal(loginButton.textContent, dictionaries.en.truy_cap_he_thong);
    assert.match(flags['login-flag-en'].className, /active/);
    assert.equal(flags['login-flag-en'].getAttribute('aria-pressed'), 'true');
    assert.equal(flags['login-flag-vi'].getAttribute('aria-pressed'), 'false');
    assert.equal(
        i18n.t('pos.discount.title'),
        dictionaries.en.pos.discount.title
    );

    i18n.setLanguage('fr');
    assert.equal(loginTitle.textContent, dictionaries.fr.dang_nhap);
    assert.equal(password.placeholder, dictionaries.fr.nhap_mat_khau);
    assert.match(flags['login-flag-fr'].className, /active/);
    assert.equal(flags['login-flag-fr'].getAttribute('aria-pressed'), 'true');
    assert.equal(
        i18n.t('pos.promotions.flash.subtitle'),
        dictionaries.fr.pos.promotions.flash.subtitle
    );
    assert.equal(
        i18n.t('da_tai_tai_khoan_dang_hoat_dong', { count: 3 }),
        dictionaries.fr.da_tai_tai_khoan_dang_hoat_dong.replace('{count}', '3')
    );
});

test('login language controls show flags without text codes and keep accessible names', () => {
    const auth = fs.readFileSync(path.join(root, 'view_auth.html'), 'utf8');
    const expected = {
        vi: ['🇻🇳', 'Tiếng Việt'],
        en: ['🇺🇸', 'English'],
        fr: ['🇫🇷', 'Français']
    };

    for (const [language, [flag, name]] of Object.entries(expected)) {
        const button = auth.match(new RegExp(
            `<button[^>]*id="login-flag-${language}"[^>]*>([\\s\\S]*?)</button>`
        ));
        assert.ok(button, `Missing ${language} login language button`);
        assert.ok(button[0].includes(`aria-label="${name}"`));
        assert.ok(button[0].includes(`title="${name}"`));
        assert.ok(button[1].includes(flag));
        assert.doesNotMatch(button[1], /<(?:span|small)[^>]*>\\s*(?:VI|EN|FR)\\s*</);
    }
});

test('toast and modal messages translate exact text and interpolated templates', async () => {
    const dictionaries = Object.fromEntries(languages.map(language => [
        language,
        readDictionary(language)
    ]));
    const { i18n, window } = createI18nHarness(dictionaries, []);
    const received = {};
    window.showToast = (message, type) => Object.assign(received, { message, type });
    window.confirmAction = (message, action, title, button, isDanger) => {
        Object.assign(received, { message, title, button, isDanger });
    };
    window.alert = message => {
        received.alert = message;
    };
    window.confirm = message => {
        received.confirm = message;
        return false;
    };
    await i18n.init();

    const exactMessage = dictionaries.vi.dang_nhap_that_bai;
    assert.equal(i18n.translateMessage(exactMessage), exactMessage);

    const error = 'Network unavailable';
    const templatedMessage = dictionaries.vi.loi_tai_danh_sach_tai_khoan
        .replace('{error}', error);
    const retailError = dictionaries.vi.rpos_branch_load_error.replace('{error}', error);
    const retailItem = '✅ Đã thêm: Trà xanh (2 Hộp)';
    const recordedSale = 'Đã ghi nhận giao dịch SALE-1042.';
    const warehouseError = dictionaries.vi.wh_operation_result_unknown.replace('{error}', error);
    const backendMessage = 'Đã nạp 3 đối tác từ CSDL nguồn Partners.';
    for (const language of ['en', 'fr']) {
        i18n.setLanguage(language);
        assert.equal(
            i18n.translateMessage(exactMessage),
            dictionaries[language].dang_nhap_that_bai
        );
        assert.equal(
            i18n.translateMessage(templatedMessage),
            dictionaries[language].loi_tai_danh_sach_tai_khoan.replace('{error}', error)
        );
        window.showToast(templatedMessage, 'error');
        assert.equal(
            received.message,
            dictionaries[language].loi_tai_danh_sach_tai_khoan.replace('{error}', error)
        );
        assert.equal(received.type, 'error');
        window.confirmAction(templatedMessage, () => {}, 'xac_nhan', 'dong_y', true);
        assert.equal(
            received.message,
            dictionaries[language].loi_tai_danh_sach_tai_khoan.replace('{error}', error)
        );
        assert.equal(received.title, dictionaries[language].xac_nhan);
        assert.equal(received.button, dictionaries[language].dong_y);
        assert.equal(
            i18n.translateMessage(dictionaries.vi.rpos_branch_session_required),
            dictionaries[language].rpos_branch_session_required
        );
        assert.equal(
            i18n.translateMessage(retailError),
            dictionaries[language].rpos_branch_load_error.replace('{error}', error)
        );
        assert.equal(
            i18n.translateMessage(retailItem),
            dictionaries[language].rpos_item_added
                .replace('{product}', 'Trà xanh')
                .replace('{quantity}', '2')
                .replace('{unit}', 'Hộp')
        );
        assert.equal(
            i18n.translateMessage(recordedSale),
            dictionaries[language].rpos_transaction_recorded
                .replace('{saleId}', 'SALE-1042')
                .replace('{invoiceMessage}', '')
        );
        assert.equal(
            i18n.translateMessage(dictionaries.vi.wh_voucher_number_required),
            dictionaries[language].wh_voucher_number_required
        );
        assert.equal(
            i18n.translateMessage(warehouseError),
            dictionaries[language].wh_operation_result_unknown.replace('{error}', error)
        );
        assert.equal(
            i18n.translateMessage(backendMessage),
            dictionaries[language].backend_partners_loaded.replace('{count}', '3')
        );
        window.alert(dictionaries.vi.rpos_branch_session_required);
        assert.equal(received.alert, dictionaries[language].rpos_branch_session_required);
        window.showToast(`✅ ${dictionaries.vi.rpos_branch_session_required}`, 'success');
        assert.equal(received.message, `✅ ${dictionaries[language].rpos_branch_session_required}`);
        assert.equal(window.confirm(dictionaries.vi.wh_voucher_number_required), false);
        assert.equal(received.confirm, dictionaries[language].wh_voucher_number_required);
    }
});

test('static report labels translate from Vietnamese in every supported language', async () => {
    const dictionaries = Object.fromEntries(languages.map(language => [
        language,
        readDictionary(language)
    ]));
    const { i18n } = createI18nHarness(dictionaries, []);
    await i18n.init();

    const reportKeys = Object.keys(dictionaries.vi).filter(key => key.startsWith('reports_ui_'));
    assert.ok(reportKeys.length >= 200);

    for (const language of ['en', 'fr']) {
        i18n.setLanguage(language);
        for (const key of reportKeys) {
            assert.equal(
                i18n.translateMessage(dictionaries.vi[key]),
                dictionaries[language][sourceValueKey(dictionaries, key)],
                `${language} did not translate ${key}`
            );
        }
        assert.equal(
            i18n.translateMessage('0 đơn'),
            dictionaries[language].reports_ui_orders_count.replace('{count}', '0')
        );
        assert.equal(
            i18n.translateMessage('0 mặt hàng (0 ₫)'),
            dictionaries[language].reports_ui_items_count_value
                .replace('{count}', '0')
                .replace('{amount}', '0 ₫')
        );
        assert.equal(
            i18n.translateMessage('0 đơn hàng • AOV: 0 ₫'),
            dictionaries[language].reports_ui_branch_orders_aov
                .replace('{count}', '0')
                .replace('{amount}', '0 ₫')
        );
        assert.equal(
            i18n.translateMessage('50.0% Toàn Chuỗi'),
            dictionaries[language].reports_ui_chain_share.replace('{percent}', '50.0')
        );
    }
});

test('warehouse forms and dynamic counts translate in every supported language', async () => {
    const dictionaries = Object.fromEntries(languages.map(language => [
        language,
        readDictionary(language)
    ]));
    const { i18n } = createI18nHarness(dictionaries, []);
    await i18n.init();

    const warehouseKeys = Object.keys(dictionaries.vi).filter(key => key.startsWith('warehouse_ui_'));
    assert.ok(warehouseKeys.length >= 150);

    for (const language of ['en', 'fr']) {
        i18n.setLanguage(language);
        for (const key of warehouseKeys) {
            assert.equal(
                i18n.translateMessage(dictionaries.vi[key]),
                dictionaries[language][sourceValueKey(dictionaries, key)],
                `${language} did not translate ${key}`
            );
        }
        assert.equal(
            i18n.translateMessage('Tổng: 3 mã'),
            dictionaries[language].warehouse_ui_total_codes.replace('{count}', '3')
        );
        assert.equal(
            i18n.translateMessage('Tổng cộng: 2 phiếu kho'),
            dictionaries[language].warehouse_ui_total_vouchers_count.replace('{count}', '2')
        );
    }
});

test('expiry control labels, forms, and dynamic counts translate in every language', async () => {
    const dictionaries = Object.fromEntries(languages.map(language => [
        language,
        readDictionary(language)
    ]));
    const { i18n } = createI18nHarness(dictionaries, []);
    await i18n.init();

    const expiryKeys = Object.keys(dictionaries.vi).filter(key => key.startsWith('expiry_ui_'));
    assert.ok(expiryKeys.length >= 130);

    for (const language of ['en', 'fr']) {
        i18n.setLanguage(language);
        for (const key of expiryKeys) {
            assert.equal(
                i18n.translateMessage(dictionaries.vi[key]),
                dictionaries[language][sourceValueKey(dictionaries, key)],
                `${language} did not translate ${key}`
            );
        }
        assert.equal(
            i18n.translateMessage('0 cảnh báo'),
            dictionaries[language].expiry_ui_alert_count.replace('{count}', '0')
        );
        assert.equal(
            i18n.translateMessage('0 sản phẩm'),
            dictionaries[language].expiry_ui_product_count.replace('{count}', '0')
        );
    }
});

test('all static labels in Festive and expiry views resolve through the translation dictionaries', async () => {
    const dictionaries = Object.fromEntries(languages.map(language => [
        language,
        readDictionary(language)
    ]));
    const { i18n } = createI18nHarness(dictionaries, []);
    await i18n.init();
    const userValues = new Set(['Phú Nguyễn', 'ADMIN']);

    for (const file of ['view_festive_warehouse.html', 'view_expiry_control.html']) {
        const values = getStaticUiTextValues(file).filter(value => !userValues.has(value));
        const missing = values.filter(value => !i18n.findTranslationKey(value) && !i18n.findTranslationTemplate(value));
        assert.deepEqual(missing, [], `${file} has labels without translations:\n${missing.join('\n')}`);

        for (const value of values) {
            const key = i18n.findTranslationKey(value);
            const template = key ? null : i18n.findTranslationTemplate(value);
            const sourceKey = key || template.key;
            const params = template ? template.params : {};
            for (const language of languages) {
                i18n.setLanguage(language);
                assert.equal(
                    i18n.translateMessage(value),
                    i18n.t(sourceKey, params),
                    `${language} did not translate "${value}" from ${file}`
                );
            }
            i18n.setLanguage('vi');
        }
    }
});

test('Festive and expiry dynamic messages translate in every language and fallback dictionary', async () => {
    const dictionaries = Object.fromEntries(languages.map(language => [
        language,
        readDictionary(language)
    ]));
    const fallbacks = Object.fromEntries(languages.map(language => [
        language,
        JSON.parse(fs.readFileSync(path.join(root, `${language}.json`), 'utf8'))
    ]));
    const dynamicGroups = ['festive_dynamic_messages', 'expiry_dynamic_messages'];
    const dynamicLabel = createElement();
    dynamicLabel.appendChild(createTextNode(dictionaries.vi.expiry_dynamic_messages.batch_saved));
    const { i18n, body, MutationObserver: TestMutationObserver } = createI18nHarness(
        dictionaries,
        []
    );

    await i18n.init();
    body.appendChild(dynamicLabel);
    TestMutationObserver.latest.callback([{ addedNodes: [dynamicLabel] }]);

    for (const group of dynamicGroups) {
        const keys = Object.keys(dictionaries.vi[group]).sort();
        assert.ok(keys.length > 0, `${group} should contain dynamic UI messages`);

        for (const language of languages) {
            assert.deepEqual(Object.keys(dictionaries[language][group]).sort(), keys);
            assert.deepEqual(fallbacks[language][group], dictionaries[language][group]);
        }

        for (const language of ['en', 'fr']) {
            i18n.setLanguage(language);
            for (const key of keys) {
                assert.equal(
                    i18n.translateMessage(dictionaries.vi[group][key]),
                    dictionaries[language][group][key],
                    `${language} did not translate ${group}.${key}`
                );
            }
        }
    }

    const generatedMessages = [
        ['festive_dynamic_messages', 'contract_scope_count', { active: '2', total: '4' }],
        ['festive_dynamic_messages', 'order_stock_transfer_row', {
            order: 'SO-01',
            customer: 'Customer A',
            count: '3'
        }],
        ['festive_dynamic_messages', 'contract_detail_subtitle', {
            customer: 'Customer A',
            warehouse: 'HCM',
            order: 'SO-01'
        }],
        ['expiry_dynamic_messages', 'batch_list_saved', { count: '3' }],
        ['expiry_dynamic_messages', 'action_batch_summary', {
            lot: 'LOT-01',
            expiry: '2026-12-31',
            quantity: '2',
            unit: 'Cái',
            branch: 'HCM'
        }]
    ];
    for (const language of ['en', 'fr']) {
        i18n.setLanguage(language);
        for (const [group, key, params] of generatedMessages) {
            const message = Object.entries(params).reduce(
                (text, [name, value]) => text.replaceAll(`{${name}}`, value),
                dictionaries.vi[group][key]
            );
            const expected = Object.entries(params).reduce(
                (text, [name, value]) => text.replaceAll(`{${name}}`, value),
                dictionaries[language][group][key]
            );
            assert.equal(
                i18n.translateMessage(message),
                expected,
                `${language} did not translate generated ${group}.${key}`
            );
        }
    }

    assert.equal(
        dynamicLabel.childNodes[0].nodeValue,
        dictionaries.fr.expiry_dynamic_messages.batch_saved
    );
});

test('Festive inventory and export-voucher prompts have matching translations and fallbacks', async () => {
    const keys = [
        'festive_order_export_voucher',
        'festive_order_export_voucher_required',
        'festive_order_items_invalid'
    ];
    const dictionaries = Object.fromEntries(languages.map(language => [
        language,
        readDictionary(language)
    ]));
    const fallbacks = Object.fromEntries(languages.map(language => [
        language,
        JSON.parse(fs.readFileSync(path.join(root, `${language}.json`), 'utf8'))
    ]));
    const { i18n } = createI18nHarness(dictionaries, []);
    await i18n.init();

    for (const language of languages) {
        for (const key of keys) {
            assert.equal(typeof dictionaries[language][key], 'string', `${language} is missing ${key}`);
            assert.ok(dictionaries[language][key], `${language}.${key} should not be empty`);
            assert.equal(fallbacks[language][key], dictionaries[language][key]);
        }
    }

    for (const language of ['en', 'fr']) {
        i18n.setLanguage(language);
        for (const key of keys) {
            assert.equal(
                i18n.translateMessage(dictionaries.vi[key]),
                dictionaries[language][key],
                `${language} did not translate ${key}`
            );
        }
    }
});

test('dashboard hub labels and interpolated values translate in every language', async () => {
    const dictionaries = Object.fromEntries(languages.map(language => [
        language,
        readDictionary(language)
    ]));
    const { i18n } = createI18nHarness(dictionaries, []);
    await i18n.init();

    const hubKeys = Object.keys(dictionaries.vi).filter(key => key.startsWith('hub_static_'));
    assert.ok(hubKeys.length >= 120);

    for (const language of ['en', 'fr']) {
        i18n.setLanguage(language);
        for (const key of hubKeys) {
            assert.equal(
                i18n.translateMessage(dictionaries.vi[key]),
                dictionaries[language][sourceValueKey(dictionaries, key)],
                `${language} did not translate ${key}`
            );
        }
        assert.equal(
            i18n.translateMessage('55.426 Sản Phẩm đã sẵn sàng'),
            dictionaries[language].hub_static_products_ready.replace('{count}', '55.426')
        );
        assert.equal(
            i18n.translateMessage('8 mã hàng cần in tem 38x40mm.'),
            dictionaries[language].hub_static_price_labels_needed
                .replace('{count}', '8')
                .replace('{size}', '38x40mm')
        );
    }
});

test('movement export and food-safety form labels translate in every language', async () => {
    const dictionaries = Object.fromEntries(languages.map(language => [
        language,
        readDictionary(language)
    ]));
    const { i18n } = createI18nHarness(dictionaries, []);
    await i18n.init();

    const movementKeys = Object.keys(dictionaries.vi).filter(key => key.startsWith('movement_ui_'));
    assert.ok(movementKeys.length >= 45);

    for (const language of ['en', 'fr']) {
        i18n.setLanguage(language);
        for (const key of movementKeys) {
            assert.equal(
                i18n.translateMessage(dictionaries.vi[key]),
                dictionaries[language][sourceValueKey(dictionaries, key)],
                `${language} did not translate ${key}`
            );
        }
        assert.equal(
            i18n.translateMessage('0 SKU'),
            dictionaries[language].movement_ui_sku_count.replace('{count}', '0')
        );
    }
});

test('POS quotation and warehouse action labels translate in every language', async () => {
    const dictionaries = Object.fromEntries(languages.map(language => [
        language,
        readDictionary(language)
    ]));
    const { i18n } = createI18nHarness(dictionaries, []);
    await i18n.init();

    const posKeys = Object.keys(dictionaries.vi).filter(key => key.startsWith('pos_ui_'));
    assert.ok(posKeys.length >= 55);

    for (const language of ['en', 'fr']) {
        i18n.setLanguage(language);
        for (const key of posKeys) {
            const expected = dictionaries[language][key];
            assert.ok(typeof expected === 'string' && expected.trim(), `Missing ${language}.${key}`);
            assert.equal(i18n.t(key), expected);
            // A status and a column heading can share the same Vietnamese text.
            const label = dictionaries.vi[key];
            const candidates = Object.entries(i18n.flattenTranslations(dictionaries.vi))
                .filter(([, value]) => value === label)
                .map(([candidate]) => i18n.t(candidate));
            assert.ok(candidates.includes(i18n.translateMessage(label)), `Untranslated POS label: ${label}`);
        }
    }
});

test('Retail POS forms, reports, and dynamic status labels translate in every language', async () => {
    const dictionaries = Object.fromEntries(languages.map(language => [
        language,
        readDictionary(language)
    ]));
    const { i18n } = createI18nHarness(dictionaries, []);
    await i18n.init();

    const retailKeys = Object.keys(dictionaries.vi).filter(key => key.startsWith('rpos_ui_'));
    assert.ok(retailKeys.length >= 150);

    for (const language of ['en', 'fr']) {
        i18n.setLanguage(language);
        for (const key of retailKeys) {
            assert.equal(
                i18n.translateMessage(dictionaries.vi[key]),
                dictionaries[language][sourceValueKey(dictionaries, key)],
                `${language} did not translate ${key}`
            );
        }
        assert.equal(
            i18n.translateMessage('0 PTS'),
            dictionaries[language].rpos_ui_points_count.replace('{count}', '0')
        );
        assert.equal(
            i18n.translateMessage('Tổng doanh thu ca: 0 đ'),
            dictionaries[language].rpos_ui_shift_revenue.replace('{amount}', '0 đ')
        );
        assert.equal(
            i18n.translateMessage('0 sản phẩm'),
            dictionaries[language].rpos_ui_product_count.replace('{count}', '0')
        );
        assert.equal(
            i18n.translateMessage('Độ trễ: 18ms • Băng thông tốt'),
            dictionaries[language].rpos_ui_latency_status.replace('{latency}', '18')
        );
    }
});

test('sales forms, contract terms, and dynamic counts translate in every language', async () => {
    const dictionaries = Object.fromEntries(languages.map(language => [
        language,
        readDictionary(language)
    ]));
    const { i18n } = createI18nHarness(dictionaries, []);
    await i18n.init();

    const salesKeys = Object.keys(dictionaries.vi).filter(key => key.startsWith('sales_ui_'));
    assert.ok(salesKeys.length >= 114);

    for (const language of ['en', 'fr']) {
        i18n.setLanguage(language);
        for (const key of salesKeys) {
            assert.equal(
                i18n.translateMessage(dictionaries.vi[key]),
                dictionaries[language][sourceValueKey(dictionaries, key)],
                `${language} did not translate ${key}`
            );
        }
        assert.equal(
            i18n.translateMessage('0 đối tác'),
            dictionaries[language].sales_ui_partner_count.replace('{count}', '0')
        );
        assert.equal(
            i18n.translateMessage('12 đơn • 450000 ₫'),
            dictionaries[language].sales_ui_order_sales_total
                .replace('{orders}', '12')
                .replace('{amount}', '450000 ₫')
        );
        assert.equal(
            i18n.translateMessage('• Tồn kho sẵn sàng: 100% • Khoảng cách: 18 km'),
            dictionaries[language].sales_ui_inventory_distance.replace('{distance}', '18')
        );
    }
});

test('backend statuses, errors, and partner messages translate in every language', async () => {
    const dictionaries = Object.fromEntries(languages.map(language => [
        language,
        readDictionary(language)
    ]));
    const { i18n } = createI18nHarness(dictionaries, []);
    await i18n.init();

    const backendKeys = Object.keys(dictionaries.vi).filter(key => key.startsWith('backend_ui_'));
    assert.equal(backendKeys.length, 29);

    for (const language of ['en', 'fr']) {
        i18n.setLanguage(language);
        for (const key of backendKeys) {
            assert.equal(
                i18n.translateMessage(dictionaries.vi[key]),
                dictionaries[language][sourceValueKey(dictionaries, key)],
                `${language} did not translate ${key}`
            );
        }
        assert.equal(
            i18n.translateMessage('Đã cập nhật đối tác C-01 - Cửa hàng mẫu'),
            dictionaries[language].backend_ui_partner_updated
                .replace('{code}', 'C-01')
                .replace('{name}', 'Cửa hàng mẫu')
        );
        assert.equal(
            i18n.translateMessage('Đã thực hiện 3 điều chỉnh kiểm kê.'),
            dictionaries[language].backend_ui_stock_adjusted.replace('{count}', '3')
        );
    }
});

test('dynamic confirmations and role messages translate in every language', async () => {
    const dictionaries = Object.fromEntries(languages.map(language => [
        language,
        readDictionary(language)
    ]));
    const { i18n } = createI18nHarness(dictionaries, []);
    await i18n.init();

    for (const language of ['en', 'fr']) {
        i18n.setLanguage(language);
        const role = i18n.t('hub_static_user_role');
        assert.equal(
            i18n.t('da_chuyen_vai_tro_sang', { role }),
            dictionaries[language].da_chuyen_vai_tro_sang.replace('{role}', role)
        );
        assert.equal(
            i18n.translateMessage('Đổi ngày giao hàng sang 2026-08-15?'),
            dictionaries[language].wh_delivery_date_confirm.replace('{date}', '2026-08-15')
        );
        assert.equal(
            i18n.translateMessage('Xác nhận chuyển trạng thái phiếu kho [WH-01] sang [COMPLETED]?'),
            dictionaries[language].wh_voucher_status_confirm
                .replace('{code}', 'WH-01')
                .replace('{status}', 'COMPLETED')
        );
        assert.equal(
            i18n.translateMessage('Xác nhận thao tác APPROVE cho chứng từ này?'),
            dictionaries[language].wh_voucher_action_confirm.replace('{action}', 'APPROVE')
        );
        assert.equal(
            i18n.translateMessage('⚠️ Bạn có chắc chắn muốn XÓA phiếu kho [WH-02] khỏi hệ thống?\nThao tác này sẽ xóa vĩnh viễn chứng từ và cập nhật lại sổ kho.'),
            dictionaries[language].wh_voucher_delete_confirm.replace('{code}', 'WH-02')
        );
        assert.equal(
            i18n.translateMessage('Khởi tạo cấu trúc chứng từ kho chuẩn ERP (Tạo các sheet WarehouseVouchers, WarehouseVoucherLines, WarehouseVoucherOperations, WarehouseVoucherAudit và gắn cột metadata)?'),
            dictionaries[language].warehouse_ui_setup_confirm
        );
        assert.equal(
            i18n.translateMessage('Xác nhận kết ca bán hàng hiện tại và chốt số liệu doanh thu / két tiền vào sổ sách kế toán ERP?'),
            dictionaries[language].rpos_ui_shift_close_confirm
        );
        assert.equal(
            i18n.translateMessage('Bạn có chắc chắn muốn xóa dòng lịch sử này không? Hành động này không thể hoàn tác.'),
            dictionaries[language].warehouse_ui_history_delete_confirm
        );
    }
});

test('generated print documents translate visible text and attributes', () => {
    const printSource = fs.readFileSync(path.join(root, 'js_module_print.html'), 'utf8');
    const start = printSource.indexOf('function translatePrintDocument(');
    const end = printSource.indexOf('// --- PHẦN 1:', start);
    assert.ok(start >= 0 && end > start, 'print document translator should be present');

    const translations = new Map([
        ['Mặt hàng', 'Item'],
        ['Chọn ngày...', 'Select a date...'],
        ['Giá trên nhãn', 'Label price']
    ]);
    const textNodes = [
        { nodeValue: 'Mặt hàng', parentElement: { closest: () => null } },
        { nodeValue: 'Chọn ngày...', parentElement: { closest: () => ({}) } }
    ];
    const attributes = new Map([
        ['placeholder', 'Giá trên nhãn']
    ]);
    const element = {
        hasAttribute(name) {
            return attributes.has(name);
        },
        getAttribute(name) {
            return attributes.get(name) || null;
        },
        setAttribute(name, value) {
            attributes.set(name, value);
        }
    };
    const document = {
        body: {},
        createTreeWalker() {
            let index = 0;
            return { nextNode: () => textNodes[index++] || null };
        },
        querySelectorAll() {
            return [element];
        }
    };
    const context = vm.createContext({
        i18n: {
            translateMessage(message) {
                return translations.get(message) || message;
            }
        }
    });
    vm.runInContext(
        `${printSource.slice(start, end)}\nglobalThis.translatePrintDocumentForTest = translatePrintDocument;`,
        context
    );

    context.translatePrintDocumentForTest(document);
    assert.equal(textNodes[0].nodeValue, 'Item');
    assert.equal(textNodes[1].nodeValue, 'Chọn ngày...');
    assert.equal(attributes.get('placeholder'), 'Label price');
});

test('literal i18n calls and dynamically added dashboard text update when the flag changes', async () => {
    const dictionaries = Object.fromEntries(languages.map(language => [
        language,
        readDictionary(language)
    ]));
    const tokenLabel = createElement();
    tokenLabel.appendChild(createTextNode('i18n.t("pos.discount.title")'));
    const staticVietnamese = createElement();
    staticVietnamese.appendChild(createTextNode('Giỏ hàng trống'));
    const normalizedStatic = createElement();
    normalizedStatic.appendChild(createTextNode(dictionaries.vi.bat_dau_ban_hang_ngay.toUpperCase()));
    const placeholder = createElement({ placeholder: 'i18n.t(\'pos.simple_pos.scan_placeholder\')' });
    const { i18n, body, MutationObserver: TestMutationObserver } = createI18nHarness(
        dictionaries,
        [tokenLabel, staticVietnamese, normalizedStatic, placeholder]
    );
    let indexBuilds = 0;
    const rebuildIndex = i18n.rebuildTranslationValueKeys.bind(i18n);
    i18n.rebuildTranslationValueKeys = () => {
        indexBuilds += 1;
        return rebuildIndex();
    };

    await i18n.init();
    assert.equal(indexBuilds, 1);
    const bodyScanCount = body.querySelectorAllCalls || 0;
    assert.equal(tokenLabel.childNodes[0].nodeValue, dictionaries.vi.pos.discount.title);
    assert.equal(staticVietnamese.childNodes[0].nodeValue, dictionaries.vi.gio_hang_trong_label);
    assert.equal(normalizedStatic.childNodes[0].nodeValue, dictionaries.vi.bat_dau_ban_hang_ngay);
    assert.equal(placeholder.getAttribute('placeholder'), dictionaries.vi.pos.simple_pos.scan_placeholder);

    i18n.setLanguage('en');
    assert.equal(tokenLabel.childNodes[0].nodeValue, dictionaries.en.pos.discount.title);
    assert.equal(staticVietnamese.childNodes[0].nodeValue, dictionaries.en.gio_hang_trong_label);
    assert.equal(normalizedStatic.childNodes[0].nodeValue, dictionaries.en.bat_dau_ban_hang_ngay);
    assert.equal(placeholder.getAttribute('placeholder'), dictionaries.en.pos.simple_pos.scan_placeholder);

    const dynamicContent = createElement();
    dynamicContent.appendChild(createTextNode('Bắt đầu bán hàng ngay!'));
    const dynamicLabel = createElement({ 'data-i18n': 'bat_dau_ban_hang_ngay' });
    body.appendChild(dynamicContent);
    body.appendChild(dynamicLabel);
    TestMutationObserver.latest.callback([{ addedNodes: [dynamicContent, dynamicLabel] }]);
    assert.equal(body.querySelectorAllCalls || 0, bodyScanCount);
    assert.equal(dynamicLabel.textContent, dictionaries.en.bat_dau_ban_hang_ngay);
    assert.equal(dynamicContent.childNodes[0].nodeValue, dictionaries.en.bat_dau_ban_hang_ngay);
    assert.equal(indexBuilds, 1);

    i18n.setLanguage('fr');
    assert.equal(tokenLabel.childNodes[0].nodeValue, dictionaries.fr.pos.discount.title);
    assert.equal(dynamicContent.childNodes[0].nodeValue, dictionaries.fr.bat_dau_ban_hang_ngay);
});

test('textarea placeholders translate in every language', async () => {
    const dictionaries = Object.fromEntries(languages.map(language => [
        language,
        readDictionary(language)
    ]));
    const textarea = createElement({
        'data-i18n-placeholder': 'hoi_ve_san_pham_gia_ban_kho_date_workflow'
    });
    textarea.tagName = 'TEXTAREA';
    const { i18n } = createI18nHarness(dictionaries, [textarea]);

    await i18n.init();
    assert.equal(
        textarea.getAttribute('placeholder'),
        dictionaries.vi.hoi_ve_san_pham_gia_ban_kho_date_workflow
    );

    for (const language of ['en', 'fr']) {
        i18n.setLanguage(language);
        assert.equal(
            textarea.getAttribute('placeholder'),
            dictionaries[language].hoi_ve_san_pham_gia_ban_kho_date_workflow
        );
    }
});

test('dashboard, POS, retail POS, movement, and detention static labels change with the language flag', async () => {
    const dictionaries = Object.fromEntries(languages.map(language => [
        language,
        readDictionary(language)
    ]));
    for (const language of ['en', 'fr']) {
        assert.deepEqual(
            Object.keys(dictionaries[language].screen_ui).sort(),
            Object.keys(dictionaries.vi.screen_ui).sort()
        );
        for (const section of Object.keys(dictionaries.vi.screen_ui)) {
            assert.deepEqual(
                Object.keys(dictionaries[language].screen_ui[section]).sort(),
                Object.keys(dictionaries.vi.screen_ui[section]).sort(),
                `${language} screen_ui.${section} keys should match Vietnamese`
            );
        }
    }
    const labels = [
        ['Chọn chức năng để bắt đầu làm việc', 'screen_ui.dashboard.choose_function'],
        ['Quét mã vạch hoặc nhập SKU để thêm mặt hàng vào bảng', 'screen_ui.pos.scan_add_item'],
        ['Tìm kiếm sản phẩm, barcode, khách hàng hoặc đơn hàng...', 'screen_ui.retail.search_placeholder'],
        ['Nghiệp vụ Quản Lý Kho & Vận Hành • Tạo file điều chuyển xuất kho trừ tồn', 'screen_ui.movement.subtitle'],
        ['Tìm mã SKU, barcode, tên sản phẩm, quầy...', 'screen_ui.detention.search_products']
    ];
    const elements = labels.map(([text]) => {
        const element = createElement();
        element.appendChild(createTextNode(text));
        return element;
    });
    const { i18n } = createI18nHarness(dictionaries, elements);
    const translationFor = (dictionary, key) => key.split('.').reduce(
        (value, part) => value && value[part],
        dictionary
    );

    await i18n.init();
    for (const [index, [, key]] of labels.entries()) {
        assert.equal(elements[index].childNodes[0].nodeValue, translationFor(dictionaries.vi, key));
    }

    for (const language of ['en', 'fr']) {
        i18n.setLanguage(language);
        for (const [index, [, key]] of labels.entries()) {
            assert.equal(elements[index].childNodes[0].nodeValue, translationFor(dictionaries[language], key));
        }
    }
});

test('translated HTML only changes when its language value changes', async () => {
    const dictionaries = Object.fromEntries(languages.map(language => [
        language,
        readDictionary(language)
    ]));
    const html = createElement({ 'data-i18n-html': 'screen_ui.dashboard.platform_description' });
    let htmlValue = '';
    let writes = 0;
    Object.defineProperty(html, 'innerHTML', {
        get() {
            return htmlValue;
        },
        set(value) {
            writes += 1;
            htmlValue = value;
        }
    });
    const { i18n } = createI18nHarness(dictionaries, [html]);

    await i18n.init();
    assert.equal(htmlValue, dictionaries.vi.screen_ui.dashboard.platform_description);
    i18n.applyTranslations();
    assert.equal(writes, 1);

    i18n.setLanguage('en');
    assert.equal(htmlValue, dictionaries.en.screen_ui.dashboard.platform_description);
    assert.equal(writes, 2);
    i18n.applyTranslations();
    assert.equal(writes, 2);
});

test('login account options show full names, keep usernames as values, and stay translated', () => {
    const dictionaries = Object.fromEntries(languages.map(language => [
        language,
        readDictionary(language)
    ]));
    const loaded = createLoginOptionsHarness(dictionaries, {
        usernames: [{ username: 'cashier', fullName: 'Cashier Full Name' }]
    });

    assert.equal(loaded.select.options[0].text, dictionaries.vi.chon_tai_khoan);
    assert.equal(loaded.select.options[1].text, 'Cashier Full Name');
    assert.equal(loaded.select.options[1].value, 'cashier');
    loaded.setLanguage('en');
    assert.equal(loaded.select.options[0].text, dictionaries.en.chon_tai_khoan);
    assert.equal(loaded.status.textContent, dictionaries.en.da_tai_tai_khoan_dang_hoat_dong.replace('{count}', '1'));
    assert.equal(loaded.select.options[1].text, 'Cashier Full Name');
    assert.equal(loaded.select.options[1].value, 'cashier');

    const fallback = createLoginOptionsHarness(dictionaries, {
        usernames: [{ username: 'legacy', fullName: '' }, 'cashier']
    });
    assert.equal(fallback.select.options[1].text, 'legacy');
    assert.equal(fallback.select.options[1].value, 'legacy');
    assert.equal(fallback.select.options[2].text, 'cashier');
    assert.equal(fallback.select.options[2].value, 'cashier');

    const failed = createLoginOptionsHarness(dictionaries, { error: { message: 'Network unavailable' } });
    assert.match(failed.status.textContent, /Network unavailable/);
    failed.setLanguage('fr');
    assert.equal(
        failed.status.textContent,
        dictionaries.fr.loi_tai_danh_sach_tai_khoan.replace('{error}', 'Network unavailable')
    );
});
