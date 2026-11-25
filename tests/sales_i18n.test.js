const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const VI_CHAR_RE = /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđÀÁẢÃẠĂẰẮẲẴẶÂẦẤẨẪẬÈÉẺẼẸÊỀẾỂỄỆÌÍỈĨỊÒÓỎÕỌÔỒỐỔỖỘƠỜỚỞỠỢÙÚỦŨỤƯỪỨỬỮỰỲÝỶỸỴĐ]/;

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

function decodeHtmlEntities(str) {
    return String(str || '')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'");
}

function createFakeEl(tagName = 'DIV', id = '') {
    const attrMap = new Map();
    if (id) attrMap.set('id', id);
    return {
        nodeType: 1,
        tagName: String(tagName).toUpperCase(),
        id,
        style: {},
        options: [],
        children: [],
        childNodes: [],
        className: '',
        value: '',
        _innerHTML: '',
        get innerHTML() { return this._innerHTML; },
        set innerHTML(val) {
            this._innerHTML = String(val || '');
            if (this._innerHTML === '') {
                this.options = [];
                this.children = [];
            }
        },
        textContent: '',
        innerText: '',
        disabled: false,
        placeholder: '',
        dataset: {},
        selectedIndex: -1,
        classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
        setAttribute(k, v) { attrMap.set(k, String(v)); if (k === 'placeholder') this.placeholder = String(v); },
        getAttribute(k) { return attrMap.has(k) ? attrMap.get(k) : null; },
        hasAttribute(k) { return attrMap.has(k); },
        appendChild(ch) { this.children.push(ch); this.options.push(ch); return ch; },
        querySelector() { return null; },
        querySelectorAll() { return []; },
        closest() { return null; },
        addEventListener() {}
    };
}

function createI18nVmContext(initialLang = 'fr') {
    const embedded = {
        vi: parseEmbeddedI18nHtml('i18n_vi.html', 'vi'),
        en: parseEmbeddedI18nHtml('i18n_en.html', 'en'),
        fr: parseEmbeddedI18nHtml('i18n_fr.html', 'fr')
    };
    const storage = new Map([['quickapp_language', initialLang]]);
    const domElements = new Map();
    const getOrCreate = (id, tagHint) => {
        const match = /^i18n-data-(vi|en|fr)$/.exec(id);
        if (match) return { id, textContent: JSON.stringify(embedded[match[1]]) };
        if (!domElements.has(id)) {
            const tag = tagHint || (id.includes('Select') || id.includes('Customer') || id.includes('Tier') || id.includes('Branch') ? 'SELECT' : 'DIV');
            domElements.set(id, createFakeEl(tag, id));
        }
        return domElements.get(id);
    };

    const ctx = {
        console, WeakMap, Set, Map, Object, Array, JSON, RegExp, Date, Math, Intl, Number, String, Boolean, Promise,
        parseFloat, parseInt, isFinite, isNaN,
        setTimeout: (fn) => { if (typeof fn === 'function') fn(); return 1; },
        clearTimeout() {},
        CustomEvent: function CustomEvent(t, i) { this.type = t; this.detail = i && i.detail; },
        localStorage: {
            getItem: (k) => (storage.has(k) ? storage.get(k) : null),
            setItem: (k, v) => storage.set(k, String(v)),
            removeItem: (k) => storage.delete(k)
        },
        sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
        document: {
            readyState: 'loading',
            documentElement: createFakeEl('html'),
            addEventListener() {},
            createElement: (tag) => createFakeEl(tag),
            getElementById: (id) => getOrCreate(id),
            querySelector: () => null,
            querySelectorAll: () => [],
            createTreeWalker: () => ({ nextNode: () => null })
        },
        NodeFilter: { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 }
    };
    ctx.window = ctx;
    ctx.addEventListener = () => {};
    ctx.dispatchEvent = () => {};

    let script = readUtf8('js_module_i18n.html').match(/<script>([\s\S]*)<\/script>/)[1];
    script = script.replace(/\n\/\/ Tự động khởi tạo[\s\S]*$/, '\n');
    vm.createContext(ctx);
    vm.runInContext(script, ctx);
    return { ctx, domElements };
}

test('all 6 i18n dictionary files stay in sync, cover new auth/pos/sales/rpos keys, and avoid MISA/Microsoft', () => {
    const dicts = {};
    const htmlDicts = {};
    for (const lang of ['vi', 'en', 'fr']) {
        const rawJson = readUtf8(`${lang}.json`);
        assert.equal(/\b(?:MISA|Microsoft)\b/i.test(rawJson), false, `${lang}.json must not contain MISA/Microsoft`);
        dicts[lang] = JSON.parse(rawJson);
        htmlDicts[lang] = parseEmbeddedI18nHtml(`i18n_${lang}.html`, lang);
        assert.deepEqual(Object.keys(htmlDicts[lang]).sort(), Object.keys(dicts[lang]).sort(), `i18n_${lang}.html keys drifted from ${lang}.json`);
    }

    const htmlFiles = ['view_auth.html', 'layout_mobile.html', 'view_pos.html', 'modal_pos.html', 'modal_sales.html', 'view_retail_pos.html'];
    const checkedPrefixes = ['auth_', 'mob_hero_', 'pos_ui_', 'sales_ui_', 'rpos_ui_'];
    const referencedKeys = new Set();

    for (const f of htmlFiles) {
        const html = readUtf8(f);
        for (const m of html.matchAll(/data-i18n(?:-[a-z]+)?="([^"]+)"/g)) {
            if (checkedPrefixes.some((p) => m[1].startsWith(p))) referencedKeys.add(m[1]);
        }
    }
    for (const [k] of Object.entries(dicts.vi)) {
        if (checkedPrefixes.some((p) => k.startsWith(p))) referencedKeys.add(k);
    }

    assert.ok(referencedKeys.size >= 240, `Expected 240+ new keys across auth/pos/sales/rpos, got ${referencedKeys.size}`);
    for (const k of referencedKeys) {
        for (const lang of ['vi', 'en', 'fr']) {
            assert.equal(typeof dicts[lang][k], 'string', `Missing ${k} in ${lang}.json`);
            assert.ok(dicts[lang][k].trim().length > 0, `Empty ${k} in ${lang}.json`);
            assert.equal(htmlDicts[lang][k], dicts[lang][k], `Drift in i18n_${lang}.html for ${k}`);
        }
    }

    const sampleNonViDiff = [
        'auth_hero_line1',
        'mob_hero_s1_l1',
        'pos_ui_zone1_default',
        'pos_ui_quote_tab_name',
        'pos_ui_add_quote_tab',
        'sales_ui_default_contract_notes',
        'sales_ui_in_words_prefix',
        'rpos_ui_cart_empty_title',
        'rpos_ui_cart_list_hdr'
    ];
    for (const k of sampleNonViDiff) {
        assert.notEqual(dicts.fr[k], dicts.vi[k], `Expected French translation for ${k}`);
        assert.notEqual(dicts.en[k], dicts.vi[k], `Expected English translation for ${k}`);
    }
});

test('Auth, Quotation, Sales ERP, and Retail POS HTML modules have zero unmatched Vietnamese text/placeholders/titles in fr mode', async () => {
    const { ctx } = createI18nVmContext('fr');
    await ctx.i18n.loadDictionaries();
    ctx.i18n.currentLang = 'fr';
    ctx.i18n.rebuildTranslationValueKeys();

    for (const f of ['view_auth.html', 'view_pos.html', 'modal_pos.html', 'modal_sales.html', 'view_retail_pos.html']) {
        const clean = readUtf8(f)
            .replace(/<!--[\s\S]*?-->/g, '')
            .replace(/<style[\s\S]*?<\/style>/gi, '')
            .replace(/<script[\s\S]*?<\/script>/gi, '');

        // Parse tags properly so '>' inside attribute strings doesn't split falsely
        const tagRe = /<([a-z0-9-]+)((?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*\/?>/gi;
        const attrsMiss = [];
        let m;
        while ((m = tagRe.exec(clean)) !== null) {
            const attrs = m[2] || '';
            const phM = attrs.match(/\splaceholder="([^"]+)"/i);
            if (phM && !/\sdata-i18n-placeholder=/.test(attrs)) {
                const ph = decodeHtmlEntities(phM[1]).replace(/\s+/g, ' ').trim();
                if (VI_CHAR_RE.test(ph) && !ctx.i18n.findTranslationKey(ph) && !ctx.i18n.findTranslationTemplate(ph)) {
                    attrsMiss.push(`placeholder:${ph}`);
                }
            }
            const titleM = attrs.match(/\stitle="([^"]+)"/i);
            if (titleM && !/\sdata-i18n-title=/.test(attrs)) {
                const ttl = decodeHtmlEntities(titleM[1]).replace(/\s+/g, ' ').trim();
                if (VI_CHAR_RE.test(ttl) && !ctx.i18n.findTranslationKey(ttl) && !ctx.i18n.findTranslationTemplate(ttl)) {
                    attrsMiss.push(`title:${ttl}`);
                }
            }
        }
        assert.deepEqual(attrsMiss, [], `${f} has unmatched attribute translations in fr mode`);

        // Check visible text nodes outside tags that declare data-i18n
        const strippedTags = clean.replace(/<[a-z0-9-]+(?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*\s*\/?>|<\/[a-z0-9-]+>/gi, (tag) => {
            if (/^<\//.test(tag)) return '\u0001CLOSE\u0002';
            return /data-i18n=/.test(tag) ? '\u0001I18N_OPEN\u0002' : '\u0001OPEN\u0002';
        });
        const textMiss = [];
        for (const seg of strippedTags.split(/\u0001(?:OPEN|CLOSE)\u0002/)) {
            const trimmedSeg = (seg || '').trim();
            if (!trimmedSeg || trimmedSeg.includes('\u0001I18N_OPEN\u0002')) continue;
            const val = decodeHtmlEntities(trimmedSeg).replace(/\s+/g, ' ').trim();
            if (!val || !VI_CHAR_RE.test(val)) continue;
            if (!ctx.i18n.findTranslationKey(val) && !ctx.i18n.findTranslationTemplate(val)) {
                textMiss.push(val);
            }
        }
        assert.deepEqual(textMiss, [], `${f} has unmatched visible Vietnamese text in fr mode`);
    }

    // Specific regression check for double-percent bug "REMISE (0% %)"
    const viewPos = readUtf8('view_pos.html');
    assert.ok(viewPos.includes('<span data-i18n="pos_ui_discount_label">Chiết khấu</span> (<span'));
});

test('Quotation Zone 1/2 selects and quote tabs translate cleanly in French while keeping custom price zones intact', async () => {
    const { ctx, domElements } = createI18nVmContext('fr');
    await ctx.i18n.loadDictionaries();
    ctx.i18n.currentLang = 'fr';

    const authJs = readUtf8('js_module_auth.html');
    const authConsts = authJs.slice(
        authJs.indexOf("const XPODS_COMPANY_PROFILE_STORAGE_KEY = 'xpods_company_profile';"),
        authJs.indexOf('function getActiveDatabaseMode()')
    );
    const zoneSlice = authJs.slice(
        authJs.indexOf('function sanitizeClientPriceRegions(raw)'),
        authJs.indexOf('window.getActiveDatabaseMode = getActiveDatabaseMode;')
    );
    ctx.saveAppCompanyProfile = () => {};
    ctx.getAppCompanyProfile = () => ({});
    vm.runInContext(`${authConsts}\n${zoneSlice}`, ctx);

    const resDefault = ctx.syncQuotationPriceRegionSelects();
    assert.deepEqual(
        domElements.get('locationSelect').options.map((o) => [o.value, o.textContent]),
        [
            ['ZONE_1', 'Zone tarifaire 1 (Zone 1)'],
            ['ZONE_2', 'Zone tarifaire 2 (Zone 2)']
        ]
    );
    assert.equal(resDefault.activeLabel, 'Zone tarifaire 1 (Zone 1)');

    ctx.setAppPriceRegions([{ code: 'SYD', name: 'Sydney Retail Price', description: 'NSW' }]);
    assert.deepEqual(
        domElements.get('locationSelect').options.map((o) => [o.value, o.textContent]),
        [['SYD', 'Sydney Retail Price']]
    );

    const coreJs = readUtf8('js_core.html');
    const coreTabsSlice = coreJs.slice(
        coreJs.indexOf('function coreTr_(key, fallback, params)'),
        coreJs.indexOf('function addNewSession()')
    );
    const coreEmptySlice = coreJs.slice(
        coreJs.indexOf('function updatePosEmptyState(isReady)'),
        coreJs.indexOf('window.updatePosEmptyState = updatePosEmptyState;')
    );
    vm.runInContext(`
        var sessions = [{ id: 1, name: 'Báo giá #1', items: [], discount: 0, images: [] }];
        var currentSessionId = 1;
        function switchSession() {}
        function addNewSession() {}
        ${coreTabsSlice}
        ${coreEmptySlice}
    `, ctx);

    ctx.renderTabs();
    const tabsEl = domElements.get('sessionTabsContainer');
    const tabHtml = tabsEl.children.map((c) => c.innerHTML).join('\n');
    assert.ok(tabHtml.includes('Devis #1'), `Expected Devis #1 in ${tabHtml}`);
    assert.ok(tabHtml.includes('Ajouter un devis'), `Expected Ajouter un devis in ${tabHtml}`);

    ctx.updatePosEmptyState(true);
    assert.equal(domElements.get('barcodeInput').placeholder, 'Scanner le code-barres ou saisir le SKU (Entrée)...');
    ctx.updatePosEmptyState(false);
    assert.equal(domElements.get('barcodeInput').placeholder, 'Synchronisation des données...');
});

test('js_module_sales.html translates money in words across VI/EN/FR and localizes B2B Contract defaults in French', async () => {
    const { ctx, domElements } = createI18nVmContext('fr');
    await ctx.i18n.loadDictionaries();

    const salesJs = readUtf8('js_module_sales.html');
    const innerStart = salesJs.indexOf('(function () {');
    const innerEnd = salesJs.lastIndexOf('})();');
    assert.ok(innerStart !== -1 && innerEnd > innerStart);
    const body = salesJs.slice(innerStart, innerEnd + 4);

    vm.runInContext(`
        var localProductCache = [];
        var google = undefined;
        ${body}
    `, ctx);

    ctx.i18n.currentLang = 'vi';
    assert.equal(ctx.salesDocSoTienBangChu(500000000), 'Năm trăm triệu đồng chẵn.');
    assert.equal(ctx.salesDocSoTienBangChu(0), 'Không đồng.');

    ctx.i18n.currentLang = 'en';
    assert.equal(ctx.salesDocSoTienBangChu(500000000), 'Five hundred million dongs.');
    assert.equal(ctx.salesDocSoTienBangChu(0), 'Zero dongs.');

    ctx.i18n.currentLang = 'fr';
    assert.equal(ctx.salesDocSoTienBangChu(500000000), 'Cinq cents millions de dongs.');
    assert.equal(ctx.salesDocSoTienBangChu(0), 'Zéro dong.');

    ctx.openCreateContractModal();
    assert.equal(domElements.get('contractFormTitle').value, 'CONTRAT COMMERCIAL D’ACHAT ET DE VENTE DE MARCHANDISES');
    assert.equal(
        domElements.get('contractFormNotes').value,
        'Paiement par virement bancaire à 100 % sous 15 jours à compter de la livraison et de l’émission de la facture TVA.'
    );
    assert.equal(domElements.get('contractSummaryInWords').innerText, 'En toutes lettres : Cinq cents millions de dongs.');
});
