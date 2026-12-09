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
            if (depth === 0) return source.slice(idx, i + 1);
        }
    }
    throw new Error(`Unbalanced ${openChar}${closeChar} for ${startToken}`);
}

function createFakeElement(tagName = 'DIV', attrs = {}, text = '') {
    const attrMap = new Map(Object.entries(attrs));
    const el = {
        nodeType: 1,
        tagName: String(tagName).toUpperCase(),
        style: {},
        options: [],
        checked: false,
        readOnly: false,
        value: '',
        childNodes: [],
        innerHTML: '',
        textContent: text,
        get innerText() { return this.textContent; },
        set innerText(v) { this.textContent = String(v ?? ''); },
        classList: {
            add() {},
            remove() {},
            toggle() {},
            contains() { return false; }
        },
        hasAttribute(name) { return attrMap.has(name); },
        getAttribute(name) { return attrMap.has(name) ? attrMap.get(name) : null; },
        setAttribute(name, val) { attrMap.set(name, String(val)); },
        removeAttribute(name) { attrMap.delete(name); },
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
    return el;
}

function createI18nContext(initialLang = 'fr') {
    const embedded = {
        vi: readUtf8('i18n_vi.html').match(/<script[^>]*id="i18n-data-vi"[^>]*>([\s\S]*?)<\/script>/i)[1],
        en: readUtf8('i18n_en.html').match(/<script[^>]*id="i18n-data-en"[^>]*>([\s\S]*?)<\/script>/i)[1],
        fr: readUtf8('i18n_fr.html').match(/<script[^>]*id="i18n-data-fr"[^>]*>([\s\S]*?)<\/script>/i)[1]
    };
    const storage = new Map([['quickapp_language', initialLang]]);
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
                if (match) return { id, textContent: embedded[match[1]] };
                return null;
            },
            querySelector() { return null; },
            querySelectorAll() { return []; },
            createTreeWalker() {
                return { nextNode() { return null; } };
            }
        },
        NodeFilter: {
            SHOW_TEXT: 4,
            FILTER_ACCEPT: 1,
            FILTER_REJECT: 2
        }
    };
    context.window = context;
    context.dispatchEvent = () => {};

    let script = extractScriptFromHtml('js_module_i18n.html');
    script = script.replace(/\n\/\/ Tự động khởi tạo[\s\S]*$/, '\n');
    vm.createContext(context);
    vm.runInContext(script, context);
    return context;
}

test('all 6 i18n dictionary files stay in sync and cover all emp_form_* keys', () => {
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
        const jsonKeys = Object.keys(dicts[lang]).filter((k) => k.startsWith('emp_form_')).sort();
        const htmlKeys = Object.keys(htmlDicts[lang]).filter((k) => k.startsWith('emp_form_')).sort();
        assert.deepEqual(htmlKeys, jsonKeys, `i18n_${lang}.html emp_form_* keys drifted from ${lang}.json`);
        for (const k of jsonKeys) {
            assert.equal(htmlDicts[lang][k], dicts[lang][k], `i18n_${lang}.html[${k}] drifted`);
        }
    }

    const modalHtml = readUtf8('modal_employee.html');
    const editModalStart = modalHtml.indexOf('id="hubEmployeeEditModal"');
    const editModalEnd = modalHtml.indexOf('id="hubPayrollModal"');
    const editModalBlock = modalHtml.slice(editModalStart, editModalEnd);
    const empJs = readUtf8('js_module_employee.html');

    const referencedKeys = new Set();
    for (const m of editModalBlock.matchAll(/data-i18n(?:-[a-z]+)?="(emp_form_[^"]+)"/g)) {
        referencedKeys.add(m[1]);
    }
    for (const m of empJs.matchAll(/empTr_\(\s*'(emp_form_[^']+)'/g)) {
        referencedKeys.add(m[1]);
    }
    for (const m of empJs.matchAll(/'(emp_form_[^']+)'/g)) {
        referencedKeys.add(m[1]);
    }
    for (const k of Object.keys(dicts.vi)) {
        if (k.startsWith('emp_form_')) referencedKeys.add(k);
    }

    assert.ok(referencedKeys.size >= 170, `Expected 170+ emp_form_* keys, got ${referencedKeys.size}`);

    for (const key of referencedKeys) {
        for (const lang of ['vi', 'en', 'fr']) {
            const val = dicts[lang][key];
            assert.equal(typeof val, 'string', `Missing ${key} in ${lang}.json`);
            assert.ok(val.trim().length > 0, `Empty value for ${key} in ${lang}.json`);
        }
    }

    const sampleChecks = [
        'emp_form_title_add',
        'emp_form_ph_password',
        'emp_form_save_btn_profile',
        'emp_form_all_stores_admin',
        'emp_form_perm_discount',
        'emp_form_perm_refund',
        'emp_form_save_btn_permissions',
        'emp_form_ph_insurance_salary',
        'emp_form_save_btn_payroll',
        'emp_form_log_never_logged_in',
        'emp_form_save_btn_logs',
        'emp_form_att_ratio',
        'emp_form_save_btn_attendance',
        'emp_form_footer_note'
    ];
    for (const key of sampleChecks) {
        assert.notEqual(dicts.fr[key], dicts.vi[key], `Expected French translation for ${key}`);
        assert.notEqual(dicts.en[key], dicts.vi[key], `Expected English translation for ${key}`);
    }
});

test('modal_employee.html #hubEmployeeEditModal preserves save buttons, canonical values, and has complete i18n hooks', () => {
    const modalHtml = readUtf8('modal_employee.html');
    const editStart = modalHtml.indexOf('id="hubEmployeeEditModal"');
    const editEnd = modalHtml.indexOf('id="hubPayrollModal"');
    assert.ok(editStart !== -1 && editEnd > editStart);
    const editBlock = modalHtml.slice(editStart, editEnd);

    const allSaveButtons = modalHtml.match(/class="employee-form-save-button\b/g) || [];
    assert.equal(allSaveButtons.length, 7);

    const canonicalValues = [
        'value="Toàn hệ thống (Đa ngành)"',
        'value="Đang làm việc"',
        'value="Đang sử dụng"',
        'value="Nam"',
        'value="Nữ"',
        'value="Khác"',
        'value="Không"',
        'value="Có"',
        'value="Chuyển khoản"',
        'value="Ca Hành chính"'
    ];
    for (const valAttr of canonicalValues) {
        assert.ok(editBlock.includes(valAttr), `Expected canonical form value ${valAttr} to stay intact`);
    }

    const untranslatedPlaceholders = [...editBlock.matchAll(/placeholder="([^"]*)"(?![^>]*data-i18n-placeholder)/g)]
        .map((m) => m[1])
        .filter((ph) => /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/i.test(ph));
    assert.deepEqual(untranslatedPlaceholders, [], `Untranslated Vietnamese placeholders: ${untranslatedPlaceholders.join(', ')}`);
});

test('js_module_employee.html renders Add/Edit Employee modal cleanly in French with zero Vietnamese leaks', async () => {
    const ctx = createI18nContext('fr');
    await ctx.i18n.loadDictionaries();
    ctx.i18n.currentLang = 'fr';
    ctx.i18n.rebuildTranslationValueKeys();

    const elementMap = new Map();
    const origGetById = ctx.document.getElementById;
    ctx.document.getElementById = (id) => {
        const fromDict = origGetById(id);
        if (fromDict) return fromDict;
        if (!elementMap.has(id)) {
            const tag = id.startsWith('formEmp') && (id.includes('Department') || id.includes('Manager') || id.includes('Category') || id.includes('Status') || id.includes('Shift') || id.includes('Policy') || id.includes('Timeout') || id.includes('PayMethod') || id.includes('Overtime') || id.includes('TwoFactor'))
                ? 'SELECT'
                : 'DIV';
            elementMap.set(id, createFakeElement(tag, { id }));
        }
        return elementMap.get(id);
    };

    const empSrc = readUtf8('js_module_employee.html');
    const snippets = [
        'const DEFAULT_DEPARTMENTS = ["Ban Giám Đốc","Phòng Kinh Doanh","Quầy Bán Lẻ POS","Phòng Kế Toán","Phòng Kỹ Thuật","Kho Vận & Điều Phối","F&B Lounge & Bakery","Hành chính - Nhân sự"];',
        'var allEmployees = [];',
        'var configuredEmployeeStores = [{ code: "KTT", name: "KHU TRUNG TÂM", warehouse: "WH01" }];',
        'var configuredEmployeeManagers = [];',
        'let empEditModalMode = null;',
        'let empEditModalCurrentEmpId = "";',
        extractBalancedBlock(empSrc, 'const DEPARTMENT_I18N_KEY_MAP =', '{', '}'),
        extractBalancedBlock(empSrc, 'function empTr_('),
        'function escapeEmployeeHtml(value) { return String(value === undefined || value === null ? "" : value); }',
        extractBalancedBlock(empSrc, 'function populateDynamicDropdownsAndCheckboxes('),
        extractBalancedBlock(empSrc, 'function applyEmployeeModalDynamicTexts_('),
        extractBalancedBlock(empSrc, 'function openAddNewEmployeeModal('),
        extractBalancedBlock(empSrc, 'function openEditEmployeeModal('),
        extractBalancedBlock(empSrc, 'function closeEmployeeEditModal('),
        extractBalancedBlock(empSrc, 'function switchEmpTab('),
        extractBalancedBlock(empSrc, 'function switchEmpSubTab(')
    ];

    let dynamicTranslateCalls = 0;
    const origTranslateDynamic = ctx.i18n.translateDynamicContent.bind(ctx.i18n);
    ctx.i18n.translateDynamicContent = (root) => {
        dynamicTranslateCalls++;
        return origTranslateDynamic(root);
    };

    Object.assign(ctx, {
        currentUser: 'admin',
        currentUserRole: 'admin',
        isStrictAdmin: () => true,
        getCurrentUserDisplayName: () => 'Administrator',
        getNextEmployeeSequence: () => ({ empId: 'NV000001', username: 'NV000001@DMFW' })
    });

    vm.runInContext(snippets.join('\n'), ctx);

    ctx.allEmployees = [
        {
            empId: 'NV000001',
            username: 'NV000001@DMFW',
            fullName: 'Administrator',
            role: 'admin',
            store: 'KTT',
            allowedStores: 'ALL',
            department: 'Ban Giám Đốc',
            title: 'Admin',
            workingDays: 25,
            otSalary: 500000
        }
    ];

    ctx.populateDynamicDropdownsAndCheckboxes();
    ctx.openAddNewEmployeeModal();

    assert.equal(dynamicTranslateCalls >= 1, true, 'Expected translateDynamicContent to be called on modal open');
    assert.equal(ctx.document.getElementById('empEditModalTitle').textContent, 'AJOUTER UN NOUVEL EMPLOYÉ AU SYSTÈME');
    assert.equal(ctx.document.getElementById('formEmpDepartment').value, 'Quầy Bán Lẻ POS');
    assert.equal(ctx.document.getElementById('formEmpManager').value, '');
    assert.equal(ctx.document.getElementById('formEmpTitle').value, 'Employé');

    const deptHtml = ctx.document.getElementById('formEmpDepartment').innerHTML;
    assert.ok(deptHtml.includes('Caisse POS Détail'), 'Expected French option for Quầy Bán Lẻ POS');
    assert.ok(deptHtml.includes('-- Sélectionner un département --'), 'Expected French default dept option');

    const mgrHtml = ctx.document.getElementById('formEmpManager').innerHTML;
    assert.ok(mgrHtml.includes('-- Sélectionner un responsable direct --'), 'Expected French default manager option');

    const storeHtml = ctx.document.getElementById('formStoreCheckboxesContainer').innerHTML;
    assert.ok(
        storeHtml.includes('Accès complet à tous les entrepôts & succursales (Admin uniquement)'),
        `Expected French ALL warehouse option, got: ${storeHtml}`
    );

    assert.equal(ctx.document.getElementById('empLogLastLogin').textContent, 'Pas encore connecté (Nouveau compte)');
    assert.equal(ctx.document.getElementById('empLogDevice').textContent, 'Système de gestion ERP');
    assert.equal(ctx.document.getElementById('empLogCreatedDate').textContent, "Attribué à l'enregistrement");
    assert.equal(ctx.document.getElementById('empLogCreator').textContent, 'Créé par : Administrator');

    assert.equal(ctx.document.getElementById('empAttDaysRatio').textContent, '0.0 / 26 jours ouvrés');
    assert.equal(ctx.document.getElementById('empAttOnTime').textContent, '0 jours');
    assert.equal(ctx.document.getElementById('empAttLate').textContent, '0 fois');
    assert.equal(ctx.document.getElementById('empAttOT').textContent, '0 h');
    assert.equal(ctx.document.getElementById('empAttLeave').textContent, '0 jours');

    ctx.openEditEmployeeModal('NV000001');
    assert.equal(ctx.document.getElementById('empEditModalTitle').textContent, 'METTRE À JOUR LA FICHE EMPLOYÉ');
    assert.equal(ctx.document.getElementById('empAttDaysRatio').textContent, '25.0 / 26 jours ouvrés');
    assert.equal(ctx.document.getElementById('empAttOnTime').textContent, '25 jours');
    assert.equal(ctx.document.getElementById('empAttLate').textContent, '1 fois');
    assert.equal(ctx.document.getElementById('empAttOT').textContent, '4 h');

    const modalRendered = [
        deptHtml,
        mgrHtml,
        storeHtml,
        ...[...elementMap.entries()]
            .filter(([id]) => id !== 'empFilterStore' && id !== 'empFilterDepartment')
            .map(([, el]) => `${el.textContent || ''}\n${el.innerHTML || ''}`)
    ].join('\n');

    const forbiddenLeaks = [
        'Lưu Thông tin chung',
        'Tất cả thay đổi',
        'Chưa đăng nhập',
        'Tự cấp khi lưu',
        'Người khởi tạo',
        '0 lần',
        '0 giờ',
        'ngày chuẩn',
        'Toàn quyền tất cả kho',
        'Cho phép chiết khấu factures',
        'Hủy commandes'
    ];
    for (const leak of forbiddenLeaks) {
        assert.equal(modalRendered.includes(leak), false, `Found Vietnamese leak in French employee modal output: "${leak}"`);
    }
});

test('all 6 i18n dictionary files stay in sync and cover all emp_ws_* keys', () => {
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
        const jsonKeys = Object.keys(dicts[lang]).filter((k) => k.startsWith('emp_ws_')).sort();
        const htmlKeys = Object.keys(htmlDicts[lang]).filter((k) => k.startsWith('emp_ws_')).sort();
        assert.deepEqual(htmlKeys, jsonKeys, `i18n_${lang}.html emp_ws_* keys drifted from ${lang}.json`);
        for (const k of jsonKeys) {
            assert.equal(htmlDicts[lang][k], dicts[lang][k], `i18n_${lang}.html[${k}] drifted`);
        }
    }

    const modalHtml = readUtf8('modal_employee.html');
    const wsStart = modalHtml.indexOf('id="hubEmployeeManagementModal"');
    const wsEnd = modalHtml.indexOf('id="hubEmployeeEditModal"');
    assert.ok(wsStart !== -1 && wsEnd > wsStart);
    const wsBlock = modalHtml.slice(wsStart, wsEnd);
    const empJs = readUtf8('js_module_employee.html');

    const referencedKeys = new Set();
    for (const m of wsBlock.matchAll(/data-i18n(?:-[a-z]+)?="(emp_ws_[^"]+)"/g)) {
        referencedKeys.add(m[1]);
    }
    for (const m of empJs.matchAll(/(?:empTr_|shiftTr_)\(\s*'(emp_ws_[^']+)'/g)) {
        referencedKeys.add(m[1]);
    }
    for (const m of empJs.matchAll(/'(emp_ws_[^']+)'/g)) {
        referencedKeys.add(m[1]);
    }
    for (const k of Object.keys(dicts.vi)) {
        if (k.startsWith('emp_ws_')) referencedKeys.add(k);
    }

    assert.ok(referencedKeys.size >= 310, `Expected 310+ emp_ws_* keys, got ${referencedKeys.size}`);

    for (const key of referencedKeys) {
        for (const lang of ['vi', 'en', 'fr']) {
            const val = dicts[lang][key];
            assert.equal(typeof val, 'string', `Missing ${key} in ${lang}.json`);
            assert.ok(val.trim().length > 0, `Empty value for ${key} in ${lang}.json`);
        }
    }

    const sampleChecks = [
        'emp_ws_btn_sync_db',
        'emp_ws_tab_list',
        'emp_ws_tab_shifts',
        'emp_ws_tab_attendance',
        'emp_ws_tab_sales',
        'emp_ws_tab_roles',
        'emp_ws_tab_security',
        'emp_ws_list_kpi_total',
        'emp_ws_shifts_err_schema_mismatch',
        'emp_ws_att_empty',
        'emp_ws_sales_empty_sheet',
        'emp_ws_roles_btn_role_store',
        'emp_ws_sec_2fa_disabled',
        'emp_ws_sec_footer_note'
    ];
    for (const key of sampleChecks) {
        assert.notEqual(dicts.fr[key], dicts.vi[key], `Expected French translation for ${key}`);
        assert.notEqual(dicts.en[key], dicts.vi[key], `Expected English translation for ${key}`);
    }
});

test('i18n engine does not coerce standalone numbers like "0" into currency "0 ₫"', async () => {
    const ctx = createI18nContext('fr');
    await ctx.i18n.loadDictionaries();
    ctx.i18n.currentLang = 'fr';
    ctx.i18n.rebuildTranslationValueKeys();

    assert.equal(ctx.i18n.findTranslationKey('0'), null);
    assert.equal(ctx.i18n.findTranslationKey('16'), null);
    assert.equal(ctx.i18n.findTranslationKey('18'), null);
    assert.equal(ctx.i18n.translateMessage('0'), '0');
    assert.equal(ctx.i18n.translateMessage('16'), '16');
    assert.ok(ctx.i18n.findTranslationKey('Thử việc'), 'Expected normal text lookup to still work');
});

test('modal_employee.html #hubEmployeeManagementModal preserves test invariants and has no untranslated Vietnamese placeholders', () => {
    const modalHtml = readUtf8('modal_employee.html');
    const wsStart = modalHtml.indexOf('id="hubEmployeeManagementModal"');
    const wsEnd = modalHtml.indexOf('id="hubEmployeeEditModal"');
    assert.ok(wsStart !== -1 && wsEnd > wsStart);
    const wsBlock = modalHtml.slice(wsStart, wsEnd);

    assert.ok(wsBlock.includes('Module 1 — Hồ sơ máy/adapter'));
    assert.ok(wsBlock.includes('Module 2 — Ánh xạ CSV'));
    assert.ok(wsBlock.includes('id="attendanceCsvFile"'));
    assert.ok(wsBlock.includes('id="attendanceOvertimeMultiplier"'));

    const pinInputMatch = wsBlock.match(/<input[^>]*id="secPosPinInput"[^>]*>/i);
    assert.ok(pinInputMatch, 'Missing #secPosPinInput');
    assert.equal(/\bvalue=/i.test(pinInputMatch[0]), false, '#secPosPinInput must not have a static value= attribute');

    const untranslatedPlaceholders = [...wsBlock.matchAll(/placeholder="([^"]*)"(?![^>]*data-i18n-placeholder)/g)]
        .map((m) => m[1])
        .filter((ph) => /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/i.test(ph));
    assert.deepEqual(untranslatedPlaceholders, [], `Untranslated Vietnamese placeholders in #hubEmployeeManagementModal: ${untranslatedPlaceholders.join(', ')}`);
});

test('js_module_employee.html renders main employee workspace Tabs 1-6 cleanly in French with zero Vietnamese leaks', async () => {
    const ctx = createI18nContext('fr');
    await ctx.i18n.loadDictionaries();
    ctx.i18n.currentLang = 'fr';
    ctx.i18n.rebuildTranslationValueKeys();

    const elementMap = new Map();
    const origGetById = ctx.document.getElementById;
    ctx.document.getElementById = (id) => {
        const fromDict = origGetById(id);
        if (fromDict) return fromDict;
        if (!elementMap.has(id)) {
            const tag = (id.includes('Filter') || id.includes('Select')) ? 'SELECT' : 'DIV';
            const el = createFakeElement(tag, { id });
            el.dataset = {};
            el.disabled = false;
            el.addEventListener = () => {};
            elementMap.set(id, el);
        }
        return elementMap.get(id);
    };

    const empSrc = readUtf8('js_module_employee.html');
    const tab2Start = empSrc.indexOf('// 18.3 TAB 2: LẤY LỊCH PHÂN CA TỪ GOOGLE SHEETS');
    const tab2End = empSrc.indexOf('// 18.4 TAB 3:');
    assert.ok(tab2Start !== -1 && tab2End > tab2Start);
    const tab2Source = empSrc.slice(tab2Start, tab2End);

    const rolesStart = empSrc.indexOf('function renderRolesWorkspace(');
    const rolesEnd = empSrc.indexOf('function applyRolesWorkspaceFilters(');
    assert.ok(rolesStart !== -1 && rolesEnd > rolesStart);
    const rolesSource = empSrc.slice(rolesStart, rolesEnd);

    const snippets = [
        'const DEFAULT_DEPARTMENTS = ["Ban Giám Đốc","Phòng Kinh Doanh","Quầy Bán Lẻ POS","Phòng Kế Toán","Phòng Kỹ Thuật","Kho Vận & Điều Phối","F&B Lounge & Bakery","Hành chính - Nhân sự"];',
        'var allEmployees = [];',
        'var expandedRowIds = new Set();',
        'var configuredEmployeeStores = [{ code: "KTT", name: "KHU TRUNG TÂM", warehouse: "WH01" }];',
        'var configuredEmployeeManagers = [];',
        'var currentShiftWeekOffset = 0;',
        'var employeeShiftCatalog = [];',
        'var employeeShiftEmployees = [];',
        'var employeeShiftValues = Object.create(null);',
        'var employeeShiftOriginalValues = Object.create(null);',
        'var employeeShiftDirty = Object.create(null);',
        'var employeeShiftLoadedWeek = "";',
        'var employeeShiftAvailableDates = [];',
        'var employeeShiftRequestId = 0;',
        'var employeeShiftLoading = false;',
        'var employeeShiftSaving = false;',
        'var currentAttendanceMonth = "2026-11";',
        'var currentAttendanceRecords = [];',
        'var currentAttendanceShiftMap = Object.create(null);',
        'var currentAttendanceConfig = null;',
        'var currentAttendanceLocked = false;',
        'var attendanceRequestInFlight = false;',
        'var attendanceConfigRequestInFlight = false;',
        'var attendanceActionInFlight = false;',
        'var currentSalesRecords = [];',
        'var currentStaffSalesData = [];',
        extractBalancedBlock(empSrc, 'const DEPARTMENT_I18N_KEY_MAP =', '{', '}'),
        extractBalancedBlock(empSrc, 'const CATEGORY_I18N_KEY_MAP =', '{', '}'),
        extractBalancedBlock(empSrc, 'function empTr_('),
        extractBalancedBlock(empSrc, 'function empTrYesNo_('),
        extractBalancedBlock(empSrc, 'function empTrGender_('),
        extractBalancedBlock(empSrc, 'function empTrDept_('),
        'function escapeEmployeeHtml(value) { return String(value === undefined || value === null ? "" : value); }',
        'const formatEmployeeMoney = value => window.formatERPAmount ? window.formatERPAmount(Number(value) || 0) : (Number(value) || 0).toLocaleString("vi-VN") + " ₫";',
        extractBalancedBlock(empSrc, 'function populateDynamicDropdownsAndCheckboxes('),
        extractBalancedBlock(empSrc, 'function renderEmployeeTable('),
        tab2Source,
        extractBalancedBlock(empSrc, 'function changeAttendanceMonth('),
        extractBalancedBlock(empSrc, 'function renderAttendanceWorkspace('),
        extractBalancedBlock(empSrc, 'function renderAttendanceRecords('),
        extractBalancedBlock(empSrc, 'function renderStaffSalesWorkspace('),
        rolesSource,
        extractBalancedBlock(empSrc, 'function switchSecTab('),
        extractBalancedBlock(empSrc, 'function initSecurityWorkspaceTab('),
        extractBalancedBlock(empSrc, 'function checkSecPassStrength(')
    ];

    Object.assign(ctx, {
        formatERPAmount: value => Number(value || 0).toLocaleString('fr-FR'),
        confirm: () => true,
        prompt: () => '',
        alert: () => {},
        isStrictAdmin: () => true,
        hasAppPermission: () => true,
        getAppRoleDisplayName: (r) => (r === 'admin' ? 'Administrateur' : String(r || '')),
        formatEmployeeCurrency: (v) => `${Number(v || 0)} VND`,
        getEmployeeAllowedStoresList: (emp) => String((emp && emp.allowedStores) || '').split(',').map((s) => s.trim()).filter(Boolean),
        renderStaffPermissionsSummary: () => '<span>Admin</span>',
        getCurrentUser: () => ({
            empId: 'NV000001',
            username: 'NV000001@DMFW',
            fullName: 'Administrator',
            role: 'admin',
            store: 'KTT',
            allowedStores: 'ALL',
            department: 'Ban Giám Đốc',
            title: 'Admin'
        }),
        getAllConfiguredEmployeesForSecurity: () => ctx.allEmployees,
        getCurrentUserDisplayName: () => 'Administrator',
        getNextEmployeeSequence: () => ({ empId: 'NV000001', username: 'NV000001@DMFW' }),
        showNotification: () => {},
        showToast: () => {}
    });

    vm.runInContext(snippets.join('\n'), ctx);

    ctx.allEmployees = [
        {
            empId: 'NV000001',
            username: 'NV000001@DMFW',
            fullName: 'Administrator',
            role: 'admin',
            store: 'KTT',
            allowedStores: 'ALL',
            department: 'Ban Giám Đốc',
            title: 'Admin',
            category: 'Toàn hệ thống (Đa ngành)',
            status: 'Đang làm việc',
            accountStatus: 'Đang sử dụng',
            gender: 'Nam',
            baseSalary: 15000000,
            workingDays: 25,
            otSalary: 500000,
            totalIncome: 15500000,
            shift: 'Ca Hành chính',
            salaryPolicy: 'Thỏa thuận',
            lunchAllowance: 'Có',
            hasDependentDeduction: 'Không',
            email: '',
            phone: ''
        }
    ];
    ctx.expandedRowIds.add('NV000001');

    ctx.populateDynamicDropdownsAndCheckboxes();
    ctx.renderEmployeeTable(ctx.allEmployees);

    const dates = ctx.getShiftWeekDates(0);
    assert.equal(dates.length, 7);
    ctx.employeeShiftCatalog = [];
    ctx.employeeShiftEmployees = ctx.allEmployees;
    ctx.renderShiftScheduleMatrix();
    ctx.setShiftMatrixMessage('SCHEMA_MISMATCH:Không tìm thấy danh mục Time Shift/Shift trong sheet Data Roster (hoặc List cũ).', 'error');

    ctx.changeAttendanceMonth(0);
    ctx.renderAttendanceRecords();
    ctx.renderStaffSalesWorkspace();
    ctx.renderRolesWorkspace();
    ctx.initSecurityWorkspaceTab();
    ctx.checkSecPassStrength('');

    const renderedText = [...elementMap.values()]
        .map((el) => `${el.textContent || ''}\n${el.innerHTML || ''}\n${el.value || ''}`)
        .join('\n');

    const visibleRenderedText = [...elementMap.values()]
        .map((el) => {
            const cleanHtml = String(el.innerHTML || '').replace(/\bvalue="[^"]*"/g, '');
            const valPart = el.tagName === 'SELECT' ? '' : String(el.value || '');
            return `${el.textContent || ''}\n${cleanHtml}\n${valPart}`;
        })
        .join('\n');

    const expectedFrench = [
        'Affichage 1 / 1 employés',
        'Tous les entrepôts',
        'Semaine :',
        'Lun (',
        'Dim (',
        'SCHEMA_MISMATCH :',
        'Mois ',
        '0.00 h',
        'Aucun pointage enregistré pour ce mois.',
        'Aucune source de ventes/commissions',
        'Rôle/Entrepôt',
        'Administrateur',
        'Direction générale',
        'Non saisi',
        '2FA Authenticator non configuré.'
    ];
    for (const phrase of expectedFrench) {
        assert.ok(renderedText.includes(phrase), `Expected French phrase "${phrase}" in employee workspace output`);
    }

    const forbiddenViLeaks = [
        'Hiển thị 1 / 1 nhân sự',
        'Toàn quyền tất cả kho',
        'Thứ 2 (',
        'Chủ nhật (',
        'Tháng ',
        '0.00 giờ',
        'Không có bản ghi chấm công',
        'Chưa có nguồn doanh số',
        'Vai trò/kho',
        'Ban Giám Đốc',
        'Chưa nhập',
        '2FA Authenticator chưa được thiết lập',
        'Cấu hình máy chấm công',
        'Nhập CSV',
        'Khởi tạo',
        'Độ an toàn mật khẩu',
        'Tất cả thay đổi sẽ được cập nhật'
    ];
    for (const leak of forbiddenViLeaks) {
        assert.equal(visibleRenderedText.includes(leak), false, `Found Vietnamese leak in French employee workspace output: "${leak}"`);
    }
});
