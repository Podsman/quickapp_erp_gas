const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');

const VI_CHAR_RE = /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđÀÁẢÃẠĂẰẮẲẴẶÂẦẤẨẪẬÈÉẺẼẸÊỀẾỂỄỆÌÍỈĨỊÒÓỎÕỌÔỒỐỔỖỘƠỜỚỞỠỢÙÚỦŨỤƯỪỨỬỮỰỲÝỶỸỴĐ]/;
const VI_STRICT_RE = /[ĂĐĨŨƠƯăđĩũơưẠ-Ỹạ-ỹ]/;

const HTML_FILES = [
    'modal_warehouse.html',
    'view_movement.html',
    'view_expiry_control.html',
    'modal_delivery.html',
    'modal_released_products.html',
    'view_festive_warehouse.html',
    'modal_bom.html'
];

const JS_FILES = [
    'js_module_delivery.html',
    'js_module_movement.html',
    'js_module_expiry.html',
    'js_module_released_products.html',
    'js_module_warehouse.html',
    'js_module_bom.html',
    'js_module_festive_warehouse.html'
];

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

function lookupKey(dict, key) {
    if (!dict || !key) return undefined;
    if (Object.prototype.hasOwnProperty.call(dict, key)) return dict[key];
    if (key.includes('.')) {
        let cur = dict;
        for (const part of key.split('.')) {
            if (cur && typeof cur === 'object' && Object.prototype.hasOwnProperty.call(cur, part)) {
                cur = cur[part];
            } else {
                return undefined;
            }
        }
        return cur;
    }
    return undefined;
}

function normalizeTranslationValue(value) {
    return String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[đĐ]/g, 'd')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim()
        .replace(/\s+/g, ' ');
}

function buildTranslationValueIndex(dict) {
    const exact = new Map();
    const normalized = new Map();
    const templates = [];

    function visit(value, pathParts) {
        if (typeof value === 'string') {
            const key = pathParts.join('.');
            if (!exact.has(value)) exact.set(value, key);
            const normalizedValue = normalizeTranslationValue(value);
            if (normalizedValue && !normalized.has(normalizedValue)) normalized.set(normalizedValue, key);
            if (/\{[^{}]+\}/.test(value)) {
                const parts = value.split(/\{[^{}]+\}/g);
                const pattern = parts.map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\s\\S]*?');
                templates.push({ key, pattern: new RegExp(`^${pattern}$`, 'i') });
            }
            return;
        }
        if (!value || typeof value !== 'object') return;
        for (const [key, child] of Object.entries(value)) {
            visit(child, [...pathParts, key]);
        }
    }

    visit(dict, []);
    return { exact, normalized, templates };
}

function hasTranslationForValue(value, indexes, dicts) {
    const normalized = normalizeTranslationValue(value);
    let key = indexes.vi.exact.get(value) ||
        (normalized && /[a-z]/.test(normalized) ? indexes.vi.normalized.get(normalized) : null);
    if (!key) {
        const template = indexes.vi.templates.find((entry) => entry.pattern.test(value));
        if (template) key = template.key;
    }
    return Boolean(key && ['vi', 'en', 'fr'].every((lang) => {
        const translated = lookupKey(dicts[lang], key);
        return typeof translated === 'string' && translated.trim().length > 0;
    }));
}

function decodeHtmlEntities(str) {
    return String(str || '')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&nbsp;/g, ' ');
}

function createFakeEl(tagName = 'DIV', id = '') {
    const attrMap = new Map();
    if (id) attrMap.set('id', id);
    return {
        nodeType: 1,
        tagName: String(tagName).toUpperCase(),
        id,
        style: { setProperty() {} },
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
        readOnly: false,
        placeholder: '',
        title: '',
        dataset: {},
        selectedIndex: -1,
        classList: {
            add() {},
            remove() {},
            toggle() {},
            contains() { return false; }
        },
        setAttribute(k, v) {
            attrMap.set(k, String(v));
            if (k === 'placeholder') this.placeholder = String(v);
            if (k === 'title') this.title = String(v);
        },
        getAttribute(k) { return attrMap.has(k) ? attrMap.get(k) : null; },
        hasAttribute(k) { return attrMap.has(k); },
        removeAttribute(k) { attrMap.delete(k); },
        appendChild(ch) { this.children.push(ch); this.options.push(ch); return ch; },
        removeChild(ch) { return ch; },
        add(opt) { this.options.push(opt); },
        querySelector() { return null; },
        querySelectorAll() { return []; },
        closest() { return null; },
        focus() {},
        click() {},
        select() {},
        addEventListener() {},
        removeEventListener() {}
    };
}

async function createI18nVmContext(initialLang = 'fr') {
    const embedded = {
        vi: parseEmbeddedI18nHtml('i18n_vi.html', 'vi'),
        en: parseEmbeddedI18nHtml('i18n_en.html', 'en'),
        fr: parseEmbeddedI18nHtml('i18n_fr.html', 'fr')
    };
    const storage = new Map([['quickapp_language', initialLang]]);
    const domElements = new Map();
    const windowListeners = new Map();
    const docListeners = new Map();

    const getOrCreate = (id, tagHint) => {
        const match = /^i18n-data-(vi|en|fr)$/.exec(id);
        if (match) return { id, textContent: JSON.stringify(embedded[match[1]]) };
        if (!domElements.has(id)) {
            const tag = tagHint || (/Select|Warehouse|Filter|Branch|Reason|Status/.test(id) ? 'SELECT' : 'DIV');
            domElements.set(id, createFakeEl(tag, id));
        }
        return domElements.get(id);
    };

    const ctx = {
        console, WeakMap, Set, Map, Object, Array, JSON, RegExp, Date, Math, Intl, Number, String, Boolean, Promise, Error, URL, Blob,
        parseFloat, parseInt, isFinite, isNaN, encodeURIComponent, decodeURIComponent,
        setTimeout: (fn) => { if (typeof fn === 'function') fn(); return 1; },
        clearTimeout() {},
        confirm: () => true,
        alert: () => {},
        prompt: () => '',
        navigator: { clipboard: { writeText: async () => {} } },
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
            body: createFakeEl('body'),
            head: createFakeEl('head'),
            addEventListener(evt, fn) {
                if (!docListeners.has(evt)) docListeners.set(evt, []);
                docListeners.get(evt).push(fn);
            },
            dispatchEvent(evt) {
                const list = docListeners.get(evt && evt.type) || [];
                list.forEach((fn) => fn(evt));
            },
            createElement: (tag) => createFakeEl(tag),
            getElementById: (id) => ['movementMainWorkspace', 'expiryMainWorkspace', 'bomConfigModal', 'hamperScheduleModal'].includes(id) ? null : getOrCreate(id),
            querySelector: () => null,
            querySelectorAll: () => [],
            createTreeWalker: () => ({ nextNode: () => null })
        },
        NodeFilter: { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 },
        XLSX: undefined
    };
    ctx.window = ctx;
    ctx.addEventListener = (evt, fn) => {
        if (!windowListeners.has(evt)) windowListeners.set(evt, []);
        windowListeners.get(evt).push(fn);
    };
    ctx.dispatchEvent = (evt) => {
        const list = windowListeners.get(evt && evt.type) || [];
        list.forEach((fn) => fn(evt));
    };

    let i18nScript = readUtf8('js_module_i18n.html').match(/<script>([\s\S]*)<\/script>/)[1];
    i18nScript = i18nScript.replace(/\n\/\/ Tự động khởi tạo[\s\S]*$/, '\n');
    vm.createContext(ctx);
    vm.runInContext(i18nScript, ctx);
    await ctx.i18n.init();
    return { ctx, domElements, windowListeners };
}

test('all 6 i18n dictionaries are synced, keep festive_static_labels (118) & festive_dynamic_messages, and avoid MISA/Microsoft', () => {
    const dicts = {};
    const htmlDicts = {};
    for (const lang of ['vi', 'en', 'fr']) {
        const rawJson = readUtf8(`${lang}.json`);
        assert.equal(/\b(?:MISA|Microsoft)\b/i.test(rawJson), false, `${lang}.json must not contain MISA/Microsoft`);
        dicts[lang] = JSON.parse(rawJson);
        htmlDicts[lang] = parseEmbeddedI18nHtml(`i18n_${lang}.html`, lang);
        assert.deepEqual(Object.keys(htmlDicts[lang]).sort(), Object.keys(dicts[lang]).sort(), `i18n_${lang}.html drifted from ${lang}.json`);
        assert.equal(Object.keys(dicts[lang].festive_static_labels || {}).length, 118, `festive_static_labels count changed in ${lang}.json`);
        assert.ok(dicts[lang].festive_dynamic_messages && Object.keys(dicts[lang].festive_dynamic_messages).length >= 90, `festive_dynamic_messages missing in ${lang}.json`);
    }

    assert.deepEqual(Object.keys(dicts.en).sort(), Object.keys(dicts.vi).sort(), 'en.json and vi.json keys differ');
    assert.deepEqual(Object.keys(dicts.fr).sort(), Object.keys(dicts.vi).sort(), 'fr.json and vi.json keys differ');

    const callRe = /\b(?:delivTr_|moveTr_|expTr_|rpT|whTr_|warehouseVoucherT|bomTr_|festiveT|i18n\.t)\(\s*(['"`])([a-zA-Z0-9_.]+)\1(\s*\+)?/g;
    const referencedKeys = new Set();

    for (const f of [...HTML_FILES, ...JS_FILES]) {
        const content = readUtf8(f);
        assert.equal(/\b(?:MISA|Microsoft)\b/i.test(content), false, `${f} must not contain MISA/Microsoft`);
        for (const m of content.matchAll(callRe)) {
            if (!m[3]) referencedKeys.add(m[2]);
        }
        for (const m of content.matchAll(/data-i18n(?:-[a-z-]+)?="([a-zA-Z0-9_.]+)"/g)) {
            referencedKeys.add(m[1]);
        }
    }

    assert.ok(referencedKeys.size >= 1400, `Expected 1400+ referenced keys in warehouse & festive modules, got ${referencedKeys.size}`);

    const prefixes = ['deliv_', 'move_', 'exp_', 'rp_', 'wh_', 'bom_', 'fest_', 'festive_'];
    for (const k of referencedKeys) {
        for (const lang of ['vi', 'en', 'fr']) {
            const val = lookupKey(dicts[lang], k);
            assert.equal(typeof val, 'string', `Missing key ${k} in ${lang}.json`);
            assert.ok(val.trim().length > 0, `Empty value for ${k} in ${lang}.json`);
            const hVal = lookupKey(htmlDicts[lang], k);
            assert.equal(hVal, val, `Mismatch in i18n_${lang}.html for ${k}`);
        }
        if (prefixes.some((p) => k.startsWith(p))) {
            assert.equal(VI_CHAR_RE.test(dicts.en[k] || lookupKey(dicts.en, k)), false, `EN leak of VI diacritics in ${k}: ${lookupKey(dicts.en, k)}`);
            assert.equal(VI_STRICT_RE.test(dicts.fr[k] || lookupKey(dicts.fr, k)), false, `FR strict leak of VI diacritics in ${k}: ${lookupKey(dicts.fr, k)}`);
        }
    }
});

test('all 7 warehouse and festive HTML views use valid data-i18n* attributes without untranslated Vietnamese labels', () => {
    const dicts = {
        vi: JSON.parse(readUtf8('vi.json')),
        en: JSON.parse(readUtf8('en.json')),
        fr: JSON.parse(readUtf8('fr.json'))
    };
    const translationIndexes = {
        vi: buildTranslationValueIndex(dicts.vi),
        en: buildTranslationValueIndex(dicts.en),
        fr: buildTranslationValueIndex(dicts.fr)
    };

    const voidTags = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
    const attrI18nMap = {
        placeholder: 'data-i18n-placeholder',
        title: 'data-i18n-title',
        'aria-label': 'data-i18n-aria'
    };
    const violations = [];

    for (const file of HTML_FILES) {
        const raw = readUtf8(file);
        assert.equal(/\bdata-i18n-aria-label\b/.test(raw), false, `${file} must use data-i18n-aria, not data-i18n-aria-label`);

        const noComments = raw.replace(/<!--[\s\S]*?-->/g, '');
        const tokenRe = /<([a-zA-Z0-9-]+)([^>]*)>|<\/([a-zA-Z0-9-]+)\s*>|([^<]+)/g;
        const stack = [];
        let m;

        while ((m = tokenRe.exec(noComments)) !== null) {
            if (m[1]) {
                const tag = m[1].toLowerCase();
                const attrs = m[2] || '';
                const selfClosing = /\/\s*$/.test(attrs) || voidTags.has(tag);

                // Validate any data-i18n* attribute on this tag
                for (const am of attrs.matchAll(/data-i18n(?:-[a-z-]+)?="([^"]+)"/g)) {
                    const key = am[1];
                    for (const lang of ['vi', 'en', 'fr']) {
                        const resolved = lookupKey(dicts[lang], key);
                        assert.equal(typeof resolved, 'string', `Unresolved key "${key}" in ${file} (${lang})`);
                        assert.ok(resolved.trim().length > 0, `Empty translation "${key}" in ${file} (${lang})`);
                    }
                }

                // Validate placeholder / title / aria-label containing Vietnamese have matching data-i18n-*
                for (const [attrName, i18nAttr] of Object.entries(attrI18nMap)) {
                    const aMatch = attrs.match(new RegExp(`(?:^|\\s)${attrName}="([^"]*)"`, 'i'));
                    if (aMatch && VI_CHAR_RE.test(decodeHtmlEntities(aMatch[1])) &&
                        !hasTranslationForValue(decodeHtmlEntities(aMatch[1]), translationIndexes, dicts)) {
                        if (!new RegExp(`(?:^|\\s)${i18nAttr}="[^"]+"`, 'i').test(attrs)) {
                            violations.push(`${file}: attribute ${attrName}="${aMatch[1]}" lacks ${i18nAttr}`);
                        }
                    }
                }

                const hasTextI18n = /(?:^|\s)data-i18n(?:-html)?="[^"]+"/i.test(attrs);
                const parentInherited = stack.some((s) => s.skipChildren || s.hasHtmlI18n);
                const isHtmlI18n = /(?:^|\s)data-i18n-html="[^"]+"/i.test(attrs);
                const skipChildren = parentInherited || tag === 'script' || tag === 'style' || isHtmlI18n;

                if (!selfClosing) {
                    stack.push({ tag, hasTextI18n, hasHtmlI18n: isHtmlI18n || parentInherited, skipChildren });
                }
            } else if (m[3]) {
                const closeTag = m[3].toLowerCase();
                while (stack.length && stack[stack.length - 1].tag !== closeTag) stack.pop();
                if (stack.length && stack[stack.length - 1].tag === closeTag) stack.pop();
            } else if (m[4]) {
                const text = decodeHtmlEntities(m[4]).trim();
                if (!text || !VI_CHAR_RE.test(text)) continue;
                const top = stack[stack.length - 1];
                if (top && (top.skipChildren || top.hasTextI18n)) continue;
                if (!hasTranslationForValue(text, translationIndexes, dicts)) {
                    violations.push(`${file}: untranslated visible text "${text}"`);
                }
            }
        }
    }
    assert.deepEqual(violations, [], `i18n markup violations:\n${violations.join('\n')}`);
});

test('all 7 warehouse and festive JS modules run cleanly in VI/EN/FR and handle i18n:changed', async () => {
    async function loadScriptIntoCtx(relPath, lang) {
        const { ctx, domElements, windowListeners } = await createI18nVmContext(lang);
        const script = readUtf8(relPath).match(/<script\b[^>]*>([\s\S]*?)<\/script>/i)[1];
        vm.runInContext(script, ctx, { filename: relPath });
        return { ctx, domElements, windowListeners };
    }

    // 1. Delivery
    {
        const { ctx } = await loadScriptIntoCtx('js_module_delivery.html', 'fr');
        assert.equal(ctx.i18n.t('deliv_js_reason_co01'), 'Endommagé (CO01)');
        assert.doesNotThrow(() => ctx.dispatchEvent(new ctx.CustomEvent('i18n:changed', { detail: { lang: 'en' } })));
    }

    // 2. Movement
    {
        const { ctx } = await loadScriptIntoCtx('js_module_movement.html', 'fr');
        const zonesFr = ctx.getMovementPriceZones();
        assert.equal(zonesFr[0].name, 'Zone tarifaire 1 (Zone 1)');
        assert.equal(zonesFr[1].name, 'Zone tarifaire 2 (Zone 2)');
        assert.equal(ctx.i18n.t('move_js_mode_export_title'), 'Sortie Stock Movement (CSV)');
        assert.doesNotThrow(() => ctx.dispatchEvent(new ctx.CustomEvent('i18n:changed', { detail: { lang: 'en' } })));
    }

    // 3. Expiry Control
    {
        const { ctx } = await loadScriptIntoCtx('js_module_expiry.html', 'en');
        assert.equal(ctx.i18n.t('exp_js_modal_new_title'), 'Add New Batch & Expiry Date');
        assert.doesNotThrow(() => ctx.dispatchEvent(new ctx.CustomEvent('i18n:changed', { detail: { lang: 'fr' } })));
    }

    // 4. Released Products
    {
        const { ctx } = await loadScriptIntoCtx('js_module_released_products.html', 'fr');
        assert.equal(ctx.i18n.t('rp_tpl_ext_n_cost_price'), 'Prix d’achat fournisseur estimé (HT)');
        assert.equal(ctx.i18n.t('rp_tpl_req_req'), 'Obligatoire');
        assert.doesNotThrow(() => ctx.dispatchEvent(new ctx.CustomEvent('i18n:changed', { detail: { lang: 'en' } })));
    }

    // 5. General Warehouse
    {
        const { ctx } = await loadScriptIntoCtx('js_module_warehouse.html', 'fr');
        assert.equal(ctx.i18n.t('wh_js_hub_title'), 'GESTION D’ENTREPÔT');
        assert.equal(ctx.i18n.t('wh_pr_default_title'), 'BON D’ENTREPÔT');
        assert.equal(typeof ctx.getNextVoucherSequence, 'function');
        assert.equal(ctx.incrementVoucherSequence, undefined);
        assert.doesNotThrow(() => ctx.dispatchEvent(new ctx.CustomEvent('i18n:changed', { detail: { lang: 'en' } })));
    }

    // 6. BOM Recipes & Hamper Schedule
    {
        const { ctx } = await loadScriptIntoCtx('js_module_bom.html', 'fr');
        assert.equal(ctx.i18n.t('bom_js_title'), 'Configuration des Nomenclatures Coffrets / Combos (BOM)');
        assert.equal(ctx.i18n.t('bom_js_sched_title'), 'Planning d’Expédition et Livraison des Coffrets Festive');
        assert.doesNotThrow(() => ctx.dispatchEvent(new ctx.CustomEvent('i18n:changed', { detail: { lang: 'en' } })));
    }

    // 7. Festive Warehouse (VI/EN/FR festiveDocSoTienBangChu + dot-path + i18n:changed)
    {
        const { ctx } = await loadScriptIntoCtx('js_module_festive_warehouse.html', 'vi');
        assert.equal(ctx.festiveDocSoTienBangChu(500000000), 'Năm trăm triệu đồng chẵn.');

        ctx.i18n.setLanguage('en');
        assert.equal(ctx.festiveDocSoTienBangChu(500000000), 'Five hundred million dong only.');
        assert.equal(ctx.i18n.t('fest_js_con_default_title'), 'COMMERCIAL SALES CONTRACT');

        ctx.i18n.setLanguage('fr');
        assert.equal(ctx.festiveDocSoTienBangChu(500000000), 'Cinq cents millions dongs.');
        assert.equal(ctx.i18n.t('fest_js_con_default_title'), 'CONTRAT COMMERCIAL DE VENTE');
        const dotMsg = ctx.i18n.t('festive_dynamic_messages.contract_detail_subtitle', { customer: 'ACME', warehouse: 'HCM', order: 'DH-01' });
        assert.ok(dotMsg.includes('ACME') && dotMsg.includes('HCM') && !VI_STRICT_RE.test(dotMsg));
        assert.doesNotThrow(() => ctx.dispatchEvent(new ctx.CustomEvent('i18n:changed', { detail: { lang: 'fr' } })));
    }
});
