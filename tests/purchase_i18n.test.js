const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const VI_CHAR_RE = /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđÀÁẢÃẠĂẰẮẲẴẶÂẦẤẨẪẬÈÉẺẼẸÊỀẾỂỄỆÌÍỈĨỊÒÓỎÕỌÔỒỐỔỖỘƠỜỚỞỠỢÙÚỦŨỤƯỪỨỬỮỰỲÝỶỸỴĐ]/;
// Vietnamese-exclusive glyphs (excludes letters shared with French such as à, â, é, è, ê, î, ô, ù, û, ç)
const VI_STRICT_RE = /[ăđơưĂĐƠƯảãạằắẳẵặầấẩẫậẻẽẹềếểễệỉĩịỏõọồốổỗộờớởỡợủũụừứửữựỳýỷỹỵÁẢÃẠẰẮẲẴẶẦẤẨẪẬẺẼẸỀẾỂỄỆỈĨỊỎÕỌỒỐỔỖỘỜỚỞỠỢỦŨỤỪỨỬỮỰỲÝỶỸỴ]/;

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
        style: { setProperty(k, v) { this[k] = String(v); }, removeProperty(k) { delete this[k]; } },
        options: [],
        children: [],
        childNodes: [],
        className: '',
        value: '',
        checked: undefined,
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
        title: '',
        dataset: {},
        selectedIndex: -1,
        classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
        focus() {},
        select() {},
        click() {},
        setAttribute(k, v) {
            attrMap.set(k, String(v));
            if (k === 'placeholder') this.placeholder = String(v);
            if (k === 'title') this.title = String(v);
        },
        getAttribute(k) { return attrMap.has(k) ? attrMap.get(k) : null; },
        hasAttribute(k) { return attrMap.has(k); },
        appendChild(ch) { this.children.push(ch); this.options.push(ch); return ch; },
        querySelector() { return null; },
        querySelectorAll() { return []; },
        closest() { return null; },
        addEventListener() {}
    };
}

function createPurchaseI18nVmContext(initialLang = 'fr') {
    const embedded = {
        vi: parseEmbeddedI18nHtml('i18n_vi.html', 'vi'),
        en: parseEmbeddedI18nHtml('i18n_en.html', 'en'),
        fr: parseEmbeddedI18nHtml('i18n_fr.html', 'fr')
    };
    const storage = new Map([['quickapp_language', initialLang]]);
    const domElements = new Map();
    const listeners = new Map();
    const toasts = [];
    let printCount = 0;

    const getOrCreate = (id, tagHint) => {
        const match = /^i18n-data-(vi|en|fr)$/.exec(id);
        if (match) return { id, textContent: JSON.stringify(embedded[match[1]]) };
        if (!domElements.has(id)) {
            const tag = tagHint || (/Select|Filter/.test(id) ? 'SELECT' : 'DIV');
            domElements.set(id, createFakeEl(tag, id));
        }
        return domElements.get(id);
    };

    const ctx = {
        console, WeakMap, Set, Map, Object, Array, JSON, RegExp, Date, Math, Intl, Number, String, Boolean, Promise,
        parseFloat, parseInt, isFinite, isNaN,
        setTimeout: (fn) => { if (typeof fn === 'function') fn(); return 1; },
        clearTimeout() {},
        alert() {},
        confirm: () => true,
        print() { printCount++; },
        CustomEvent: function CustomEvent(t, i) { this.type = t; this.detail = i && i.detail; },
        formatVND: (n) => `${Number(n || 0).toLocaleString('en-US')} ₫`,
        showToast: (msg, type) => { toasts.push({ msg: String(msg || ''), type }); },
        getActiveCompanyDefaults: () => ({
            companyName: 'Test Enterprise',
            warehouseCode: 'WH-CENTRAL',
            taxCode: '0310000001',
            phone: '0900000000',
            address: '123 Test St'
        }),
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
    ctx.addEventListener = (evt, fn) => {
        if (!listeners.has(evt)) listeners.set(evt, []);
        listeners.get(evt).push(fn);
    };
    ctx.dispatchEvent = (evt) => {
        const list = listeners.get(evt && evt.type) || [];
        for (const fn of list) fn(evt);
    };

    let i18nScript = readUtf8('js_module_i18n.html').match(/<script>([\s\S]*)<\/script>/)[1];
    i18nScript = i18nScript.replace(/\n\/\/ Tự động khởi tạo[\s\S]*$/, '\n');
    vm.createContext(ctx);
    vm.runInContext(i18nScript, ctx);
    return { ctx, domElements, toasts, getPrintCount: () => printCount };
}

test('all 6 i18n dictionary files stay in sync, cover purchase keys, and avoid MISA/Microsoft', () => {
    const dicts = {};
    const htmlDicts = {};
    for (const lang of ['vi', 'en', 'fr']) {
        const rawJson = readUtf8(`${lang}.json`);
        assert.equal(/\b(?:MISA|Microsoft)\b/i.test(rawJson), false, `${lang}.json must not contain MISA/Microsoft`);
        dicts[lang] = JSON.parse(rawJson);
        htmlDicts[lang] = parseEmbeddedI18nHtml(`i18n_${lang}.html`, lang);
        assert.deepEqual(Object.keys(htmlDicts[lang]).sort(), Object.keys(dicts[lang]).sort(), `i18n_${lang}.html keys drifted from ${lang}.json`);
    }

    const modalHtml = readUtf8('modal_purchase.html');
    const jsCode = readUtf8('js_module_purchase.html').match(/<script[^>]*>([\s\S]*?)<\/script>/i)[1];
    assert.equal(/\b(?:MISA|Microsoft)\b/i.test(modalHtml), false, 'modal_purchase.html must not contain MISA/Microsoft');
    assert.equal(/\b(?:MISA|Microsoft)\b/i.test(jsCode), false, 'js_module_purchase.html must not contain MISA/Microsoft');

    const checkedPrefixes = ['pur_ui_', 'pur_js_', 'pur_pr_', 'pur_ex_'];
    const referencedKeys = new Set();

    for (const m of modalHtml.matchAll(/data-i18n(?:-[a-z]+)?="([^"]+)"/g)) {
        if (dicts.vi[m[1]] === undefined) {
            assert.fail(`Missing dictionary key "${m[1]}" referenced in modal_purchase.html`);
        }
        referencedKeys.add(m[1]);
    }
    for (const m of jsCode.matchAll(/purTr_\(\s*'([^']+)'/g)) {
        assert.notEqual(dicts.vi[m[1]], undefined, `Missing dictionary key "${m[1]}" referenced in js_module_purchase.html`);
        referencedKeys.add(m[1]);
    }
    for (const k of Object.keys(dicts.vi)) {
        if (checkedPrefixes.some((p) => k.startsWith(p))) referencedKeys.add(k);
    }

    assert.ok(referencedKeys.size >= 580, `Expected 580+ purchase i18n keys, got ${referencedKeys.size}`);
    for (const k of referencedKeys) {
        for (const lang of ['vi', 'en', 'fr']) {
            assert.equal(typeof dicts[lang][k], 'string', `Missing ${k} in ${lang}.json`);
            assert.ok(dicts[lang][k].trim().length > 0, `Empty ${k} in ${lang}.json`);
            assert.equal(htmlDicts[lang][k], dicts[lang][k], `Drift in i18n_${lang}.html for ${k}`);
        }
    }

    const sampleNonViDiff = [
        'pur_ui_ph_tax_id',
        'pur_ui_vas_in_stock_title',
        'pur_ui_alloc_by_val',
        'pur_ui_mm_chip_7d',
        'pur_ui_mm_raw_zero',
        'pur_ui_mm_diag_g1_1',
        'pur_js_po_count_summary',
        'pur_js_vq_opt_best',
        'pur_js_nr_doctor_hdr',
        'pur_pr_po_title',
        'pur_pr_rcpt_title',
        'pur_pr_vq_title'
    ];
    for (const k of sampleNonViDiff) {
        assert.equal(typeof dicts.vi[k], 'string', `Missing sample key ${k} in vi`);
        assert.notEqual(dicts.fr[k], dicts.vi[k], `Expected French translation for ${k}`);
        assert.notEqual(dicts.en[k], dicts.vi[k], `Expected English translation for ${k}`);
    }
});

test('modal_purchase.html has zero unmatched Vietnamese text/placeholders/titles/aria-labels in fr mode', async () => {
    const { ctx } = createPurchaseI18nVmContext('fr');
    await ctx.i18n.loadDictionaries();
    ctx.i18n.currentLang = 'fr';
    ctx.i18n.rebuildTranslationValueKeys();

    const clean = readUtf8('modal_purchase.html')
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<style[\s\S]*?<\/style>/gi, '')
        .replace(/<script[\s\S]*?<\/script>/gi, '');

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
        const tM = attrs.match(/\stitle="([^"]+)"/i);
        if (tM && !/\sdata-i18n-title=/.test(attrs)) {
            const tt = decodeHtmlEntities(tM[1]).replace(/\s+/g, ' ').trim();
            if (VI_CHAR_RE.test(tt) && !ctx.i18n.findTranslationKey(tt) && !ctx.i18n.findTranslationTemplate(tt)) {
                attrsMiss.push(`title:${tt}`);
            }
        }
        const aM = attrs.match(/\saria-label="([^"]+)"/i);
        if (aM && !/\sdata-i18n-aria=/.test(attrs)) {
            const al = decodeHtmlEntities(aM[1]).replace(/\s+/g, ' ').trim();
            if (VI_CHAR_RE.test(al) && !ctx.i18n.findTranslationKey(al) && !ctx.i18n.findTranslationTemplate(al)) {
                attrsMiss.push(`aria:${al}`);
            }
        }
    }

    const strippedTags = clean.replace(/<[a-z0-9-]+(?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*\s*\/?>|<\/[a-z0-9-]+>/gi, (tag) => {
        if (/^<\//.test(tag)) return '\u0001CLOSE\u0002';
        return /data-i18n(?:-html)?=/.test(tag) ? '\u0001I18N_OPEN\u0002' : '\u0001OPEN\u0002';
    });
    const textMiss = [];
    for (const seg of strippedTags.split(/\u0001(?:OPEN|CLOSE)\u0002/)) {
        const trimmedSeg = (seg || '').trim();
        if (!trimmedSeg || trimmedSeg.includes('\u0001I18N_OPEN\u0002')) continue;
        const line = decodeHtmlEntities(trimmedSeg).replace(/\s+/g, ' ').trim();
        if (!line || !VI_CHAR_RE.test(line)) continue;
        if (/^[+\-]?\s*[\d.,]*\s*đ$/i.test(line) || /Nợ\s*1561:\s*0\s*đ/i.test(line)) continue;
        const litM = line.match(/^i18n\.t\(\s*["']([^"']+)["']\s*\)$/);
        if (litM) {
            const tr = ctx.i18n.t(litM[1]);
            if (tr === litM[1] || VI_STRICT_RE.test(tr)) {
                textMiss.push(`unresolved:${line}->${tr}`);
            }
            continue;
        }
        if (!ctx.i18n.findTranslationKey(line) && !ctx.i18n.findTranslationTemplate(line)) {
            textMiss.push(line);
        }
    }

    assert.deepEqual(attrsMiss, [], `Unmatched attributes in modal_purchase.html: ${attrsMiss.slice(0, 5).join(' | ')}`);
    assert.deepEqual(textMiss, [], `Unmatched text nodes in modal_purchase.html: ${textMiss.slice(0, 5).join(' | ')}`);
});

test('js_module_purchase.html runtime helpers translate currency-in-words, PO, vendor, quotes, AP aging, schedule, prints, and Min/Max across VI/EN/FR', async () => {
    const { ctx, domElements, toasts, getPrintCount } = createPurchaseI18nVmContext('fr');
    await ctx.i18n.loadDictionaries();
    ctx.i18n.currentLang = 'fr';
    ctx.i18n.rebuildTranslationValueKeys();

    const jsCode = readUtf8('js_module_purchase.html').match(/<script[^>]*>([\s\S]*?)<\/script>/i)[1];
    vm.runInContext(jsCode, ctx);

    // 1. Amount in words across VI/EN/FR
    ctx.i18n.currentLang = 'vi';
    assert.equal(ctx.numberToWordsVietnamese(500000000), 'Năm trăm triệu đồng chẵn.');
    assert.equal(ctx.numberToWordsVietnamese(0), 'Không đồng');

    ctx.i18n.currentLang = 'en';
    assert.equal(ctx.numberToWordsVietnamese(500000000), 'Five hundred million dongs.');
    assert.equal(ctx.numberToWordsVietnamese(0), 'Zero dongs.');

    ctx.i18n.currentLang = 'fr';
    assert.equal(ctx.numberToWordsVietnamese(500000000), 'Cinq cents millions de dongs.');
    assert.equal(ctx.numberToWordsVietnamese(0), 'Zéro dong.');

    // 2. Dynamic Quote Evaluation in French
    const q1 = { id: 'Q1', itemCode: 'SKU1', netPrice: 100000, status: 'Active' };
    const q2 = { id: 'Q2', itemCode: 'SKU1', netPrice: 120000, status: 'Active' };
    const evalMap = ctx.evaluateDynamicQuoteRatings([q1, q2]);
    assert.equal(evalMap.get(q1).ratingText, 'OPTIMAL (Meilleur prix & disponible)');
    assert.equal(evalMap.get(q2).ratingText, 'Prix +20 % plus élevé');

    // 3. Vendor Directory pagination + empty/summary in French
    ctx.openVendorDirectoryModal();
    const vCountBadge = domElements.get('vendorCountBadge');
    assert.ok(vCountBadge.innerText.includes('fournisseurs'), `Expected French vendor count, got "${vCountBadge.innerText}"`);
    const vTbody = domElements.get('vendorDirectoryTableBody');
    assert.equal(VI_STRICT_RE.test(vTbody.innerHTML), false, `Vendor table still had Vietnamese in FR mode: ${vTbody.innerHTML.slice(0, 200)}`);

    // 4. Purchase Orders list + KPIs in French
    ctx.openPurchaseOrderListView();
    const poTbody = domElements.get('poListTableBody');
    const poSummary = domElements.get('poListCountBadge');
    assert.ok(poSummary.innerText.includes('Total :'), `Expected French PO summary, got "${poSummary.innerText}"`);
    assert.equal(VI_STRICT_RE.test(poTbody.innerHTML), false, `PO table still had Vietnamese in FR mode: ${poTbody.innerHTML.slice(0, 200)}`);
    // Verify PO action titles & status labels don't leak Vietnamese UI labels
    assert.equal(/Xem & Sửa đơn PO|Phê duyệt đơn PO|Xóa đơn PO|Đang duyệt|Chờ duyệt|Đã duyệt/.test(poTbody.innerHTML), false);

    // 5. Vendor Quotes table & Quote Form Modal in French
    ctx.openVendorQuotesModal();
    const vqBadge = domElements.get('quotesCountBadge');
    assert.ok(vqBadge.innerText.includes('devis comparés'), `Expected French quotes badge, got "${vqBadge.innerText}"`);
    ctx.openVendorQuoteFormModal();
    assert.equal(domElements.get('quoteFormModalTitle').innerText, 'Nouveau devis fournisseur (Scan & Gestion des prix)');
    assert.equal(domElements.get('quoteItemsTableBody').innerHTML.includes('Aucun produit dans ce devis'), true);

    // 6. AP Aging & Receiving Schedule in French
    ctx.openApAgingModal();
    const apHtml = domElements.get('apAgingTableBody').innerHTML;
    assert.equal(/Trong hạn|Không có công nợ/.test(apHtml), false, `Untranslated Vietnamese in AP aging: ${apHtml}`);
    ctx.openReceivingScheduleModal();
    const schedHtml = domElements.get('receivingScheduleListContainer').innerHTML;
    assert.equal(/ĐANG GIAO HÀNG|ĐÃ PHÊ DUYỆT|Nhập kho|Không có đơn mua hàng/.test(schedHtml), false, `Untranslated Vietnamese in schedule: ${schedHtml}`);
    ctx.setScheduleView('week');
    assert.ok(toasts.some(t => t.msg.includes('Semaine')), `Expected French schedule toast, got ${JSON.stringify(toasts)}`);

    // 7. A4 Print templates in French (PO & Receipt)
    const samplePoId = (ctx.purchaseOrdersList && ctx.purchaseOrdersList[0] && ctx.purchaseOrdersList[0].id) || null;
    if (samplePoId) {
        ctx.printPurchaseOrderA4(samplePoId);
        const poPrint = domElements.get('purchasePrintContainer').innerHTML;
        assert.ok(poPrint.includes('BON DE COMMANDE'), 'Expected French PO A4 title');
        assert.equal(/ĐƠN ĐẶT HÀNG MUA|Số tiền viết bằng chữ/.test(poPrint), false);
    }
    ctx.printPurchaseReceiptA4();
    const rcptPrint = domElements.get('purchasePrintContainer').innerHTML;
    assert.ok(rcptPrint.includes('BON D’ENTRÉE EN STOCK'), 'Expected French Receipt A4 title');
    assert.equal(/Thủ kho Annam|PHIẾU NHẬP KHO MUA HÀNG/.test(rcptPrint), false);
    assert.ok(getPrintCount() >= 1);

    // 8. Min/Max MRP Calculator + Net Requirements modal in French
    ctx.openMinMaxOrderModal();
    ctx.loadSampleMinMaxSalesData();
    assert.equal(domElements.get('minMaxFileStatusBadge').innerText, 'Modèle ERP (13 lignes → 6 SKU)');
    assert.ok(domElements.get('minMaxKpiAvgSale').innerText.includes('Jour'));
    const mmSkuHtml = domElements.get('minMaxSkuTableBody').innerHTML;
    assert.ok(mmSkuHtml.includes('Délai :'), 'Expected French lead/delivery line in Min/Max SKU table');
    assert.equal(/Chạm Min \(=Min, K\.Đặt\)|Đủ nhờ Open PO|Bẫy PosDays=0/.test(mmSkuHtml), false);

    ctx.setMinMaxViewMode('vendor');
    assert.equal(domElements.get('minMaxGroupColTitle').innerText, 'FOURNISSEUR / MARQUE (AGRÉÉ)');
    assert.ok(domElements.get('minMaxGroupTableBody').innerHTML.includes('Voir SKU'));

    ctx.openMinMaxNetReqModal('F132065');
    const nrHtml = domElements.get('netReqModalBody').innerHTML;
    assert.ok(nrHtml.includes('Résultat du diagnostic automatique'), 'Expected French NetReq doctor header');
    assert.equal(/Kết Quả Tự Động Kiểm Tra|Bắt bệnh MRP/.test(nrHtml), false);

    // 9. Switching back to VI via i18n:changed refreshes active modals cleanly
    ctx.i18n.currentLang = 'vi';
    ctx.dispatchEvent(new ctx.CustomEvent('i18n:changed', { detail: { lang: 'vi' } }));
    assert.ok(domElements.get('minMaxFooterSummary').innerText.includes('Đang hiển thị'));
    assert.ok(domElements.get('netReqModalBody').innerHTML.includes('Kết Quả Tự Động Kiểm Tra'));
});
