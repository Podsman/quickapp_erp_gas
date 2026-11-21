const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');

function read(relPath) {
    return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function extractBetween(text, startMarker, endMarker, inclusiveEnd = true) {
    const startIdx = text.indexOf(startMarker);
    assert.notEqual(startIdx, -1, `Missing start marker: ${startMarker}`);
    const endIdx = text.indexOf(endMarker, startIdx);
    assert.notEqual(endIdx, -1, `Missing end marker: ${endMarker}`);
    return inclusiveEnd
        ? text.slice(startIdx, endIdx + endMarker.length)
        : text.slice(startIdx, endIdx);
}

const VOID_TAGS = new Set([
    'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
    'link', 'meta', 'param', 'source', 'track', 'wbr'
]);

function toCamel(attr) {
    return attr.replace(/^data-/, '').replace(/-([a-z])/g, (_, c) => c.toUpperCase());
}

function decodeText(str) {
    return String(str || '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}

function parseAttributes(attrStr) {
    const attrs = {};
    const re = /([a-zA-Z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
    let m;
    while ((m = re.exec(attrStr)) !== null) {
        const name = m[1].toLowerCase();
        const val = m[2] !== undefined ? m[2] : (m[3] !== undefined ? m[3] : (m[4] !== undefined ? m[4] : ''));
        attrs[name] = val;
    }
    return attrs;
}

class FakeClassList {
    constructor(el) {
        this.el = el;
    }
    _list() {
        return String(this.el._className || '').trim().split(/\s+/).filter(Boolean);
    }
    _save(arr) {
        this.el._className = [...new Set(arr)].join(' ');
    }
    add(...cls) {
        const list = this._list();
        cls.forEach((c) => {
            if (c && !list.includes(c)) list.push(c);
        });
        this._save(list);
    }
    remove(...cls) {
        const set = new Set(cls);
        this._save(this._list().filter((c) => !set.has(c)));
    }
    toggle(c, force) {
        const list = this._list();
        const has = list.includes(c);
        const shouldAdd = force !== undefined ? Boolean(force) : !has;
        if (shouldAdd && !has) {
            list.push(c);
            this._save(list);
        } else if (!shouldAdd && has) {
            this._save(list.filter((x) => x !== c));
        }
        return shouldAdd;
    }
    contains(c) {
        return this._list().includes(c);
    }
}

class FakeElement {
    constructor(tagName = 'div', ownerDoc = null, id = '') {
        this.tagName = String(tagName || 'div').toUpperCase();
        this.ownerDocument = ownerDoc;
        this.parentNode = null;
        this.children = [];
        this.style = {
            setProperty(prop, val) {
                const camel = String(prop).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
                this[prop] = val;
                this[camel] = val;
            },
            removeProperty(prop) {
                const camel = String(prop).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
                delete this[prop];
                delete this[camel];
            }
        };
        this._attrs = {};
        this.dataset = {};
        this._className = '';
        this.classList = new FakeClassList(this);
        this._text = '';
        this._innerHTML = '';
        this.value = '';
        this.files = [];
        this.options = [];
        this.selectedIndex = 0;
        this.listeners = new Map();
        this.focused = false;
        if (id) this.id = id;
    }

    get id() {
        return this._attrs.id || '';
    }
    set id(val) {
        this._attrs.id = String(val || '');
        if (this.ownerDocument && this._attrs.id) {
            this.ownerDocument._registerId(this._attrs.id, this);
        }
    }

    get className() {
        return this._className;
    }
    set className(val) {
        this._className = String(val || '');
        this._attrs.class = this._className;
    }

    setAttribute(name, val) {
        const k = String(name).toLowerCase();
        const v = String(val ?? '');
        if (k === 'id') {
            this.id = v;
            return;
        }
        if (k === 'class') {
            this.className = v;
            return;
        }
        this._attrs[k] = v;
        if (k.startsWith('data-')) {
            this.dataset[toCamel(k)] = v;
        }
    }

    getAttribute(name) {
        const k = String(name).toLowerCase();
        if (k === 'class') return this._className;
        if (Object.prototype.hasOwnProperty.call(this._attrs, k)) return this._attrs[k];
        if (k.startsWith('data-')) {
            const camel = toCamel(k);
            if (Object.prototype.hasOwnProperty.call(this.dataset, camel)) {
                return String(this.dataset[camel]);
            }
        }
        return null;
    }

    appendChild(child) {
        if (!child) return child;
        child.parentNode = this;
        this.children.push(child);
        if (this.ownerDocument && child.id) {
            this.ownerDocument._registerId(child.id, child);
        }
        if (this.tagName === 'SELECT' && child.tagName === 'OPTION') {
            this.options.push(child);
        }
        return child;
    }

    set textContent(val) {
        this._text = String(val ?? '');
        this.children = [];
        this._innerHTML = '';
    }
    get textContent() {
        if (this.children.length === 0) return this._text;
        return this._text + this.children.map((c) => c.textContent).join(' ');
    }

    set innerText(val) {
        this.textContent = val;
    }
    get innerText() {
        return this.textContent;
    }

    get innerHTML() {
        return this._innerHTML;
    }
    set innerHTML(html) {
        this._innerHTML = String(html ?? '');
        this._text = '';
        this.children = [];
        if (this.tagName === 'SELECT') this.options = [];
        this._parseHtmlInto(this._innerHTML);
    }

    _parseHtmlInto(html) {
        const stack = [this];
        const tokenRe = /<(\/?)([a-zA-Z0-9_-]+)([^>]*)>|([^<]+)/g;
        let m;
        while ((m = tokenRe.exec(html)) !== null) {
            const current = stack[stack.length - 1];
            if (m[4] !== undefined) {
                const text = decodeText(m[4]).trim();
                if (text) {
                    current._text = current._text ? `${current._text} ${text}` : text;
                }
                continue;
            }
            const isClosing = m[1] === '/';
            const tag = m[2].toLowerCase();
            const rawAttrs = m[3] || '';
            const selfClosing = rawAttrs.trim().endsWith('/') || VOID_TAGS.has(tag);

            if (isClosing) {
                for (let idx = stack.length - 1; idx >= 1; idx--) {
                    if (stack[idx].tagName.toLowerCase() === tag) {
                        stack.length = idx;
                        break;
                    }
                }
                continue;
            }

            const el = new FakeElement(tag, this.ownerDocument);
            const attrs = parseAttributes(rawAttrs.replace(/\/$/, ''));
            for (const [k, v] of Object.entries(attrs)) {
                el.setAttribute(k, v);
            }
            current.appendChild(el);
            if (!selfClosing) {
                stack.push(el);
            }
        }
    }

    focus() {
        this.focused = true;
    }

    addEventListener(type, fn) {
        if (!this.listeners.has(type)) this.listeners.set(type, new Set());
        this.listeners.get(type).add(fn);
    }

    removeEventListener(type, fn) {
        if (this.listeners.has(type)) this.listeners.get(type).delete(fn);
    }

    dispatchEvent(evt) {
        const set = this.listeners.get(evt.type);
        if (set) {
            for (const fn of [...set]) fn(evt);
        }
    }

    _matchesCompound(compound) {
        let rest = compound.trim();
        if (!rest) return true;

        const attrMatches = [];
        rest = rest.replace(/\[([^\]]+)\]/g, (_, inside) => {
            attrMatches.push(inside.trim());
            return '';
        });

        const tagMatch = rest.match(/^[a-zA-Z0-9_-]+/);
        if (tagMatch) {
            if (this.tagName.toLowerCase() !== tagMatch[0].toLowerCase()) return false;
            rest = rest.slice(tagMatch[0].length);
        }

        const idMatches = rest.match(/#[a-zA-Z0-9_-]+/g) || [];
        for (const idTok of idMatches) {
            if (this.id !== idTok.slice(1)) return false;
        }
        rest = rest.replace(/#[a-zA-Z0-9_-]+/g, '');

        const classMatches = rest.match(/\.[a-zA-Z0-9_-]+/g) || [];
        for (const clsTok of classMatches) {
            if (!this.classList.contains(clsTok.slice(1))) return false;
        }

        for (const a of attrMatches) {
            const eqIdx = a.indexOf('=');
            if (eqIdx === -1) {
                if (this.getAttribute(a) === null) return false;
            } else {
                const key = a.slice(0, eqIdx).trim();
                const expected = a.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
                if (this.getAttribute(key) !== expected) return false;
            }
        }

        return true;
    }

    _matchesChain(selector) {
        const parts = selector
            .replace(/\s*>\s*/g, ' ')
            .trim()
            .split(/\s+/)
            .filter(Boolean);
        if (parts.length === 0) return false;
        if (!this._matchesCompound(parts[parts.length - 1])) return false;

        let cursor = this.parentNode;
        for (let i = parts.length - 2; i >= 0; i--) {
            let matched = false;
            while (cursor) {
                if (cursor._matchesCompound(parts[i])) {
                    matched = true;
                    cursor = cursor.parentNode;
                    break;
                }
                cursor = cursor.parentNode;
            }
            if (!matched) return false;
        }
        return true;
    }

    matches(selector) {
        return selector
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
            .some((s) => this._matchesChain(s));
    }

    closest(selector) {
        let cur = this;
        while (cur) {
            if (cur.matches && cur.matches(selector)) return cur;
            cur = cur.parentNode;
        }
        return null;
    }

    querySelectorAll(selector) {
        const results = [];
        const walk = (node) => {
            for (const child of node.children) {
                if (child.matches(selector)) results.push(child);
                walk(child);
            }
        };
        walk(this);
        return results;
    }

    querySelector(selector) {
        return this.querySelectorAll(selector)[0] || null;
    }
}

class FakeDocument {
    constructor() {
        this._ids = new Map();
        this.body = new FakeElement('body', this, '__body__');
        this.documentElement = this.body;
        this.listeners = new Map();
        this.addCount = {};
        this.removeCount = {};
    }

    _registerId(id, el) {
        this._ids.set(id, el);
    }

    ensure(id, tag = 'div') {
        if (!this._ids.has(id)) {
            const el = new FakeElement(tag, this, id);
            this.body.appendChild(el);
        }
        return this._ids.get(id);
    }

    getElementById(id) {
        return this._ids.get(id) || null;
    }

    createElement(tag) {
        return new FakeElement(tag, this);
    }

    querySelectorAll(selector) {
        const direct = [];
        const matchList = selector.split(',').map((s) => s.trim()).filter(Boolean);
        // Handle #someId .descendant or plain selectors across body tree
        for (const s of matchList) {
            const idPrefix = s.match(/^#([a-zA-Z0-9_-]+)\s+(.+)$/);
            if (idPrefix) {
                const root = this.getElementById(idPrefix[1]);
                if (root) direct.push(...root.querySelectorAll(idPrefix[2]));
            } else if (/^#[a-zA-Z0-9_-]+$/.test(s)) {
                const found = this.getElementById(s.slice(1));
                if (found) direct.push(found);
            } else {
                direct.push(...this.body.querySelectorAll(s));
            }
        }
        return [...new Set(direct)];
    }

    querySelector(selector) {
        return this.querySelectorAll(selector)[0] || null;
    }

    addEventListener(type, fn) {
        if (!this.listeners.has(type)) this.listeners.set(type, new Set());
        this.listeners.get(type).add(fn);
        this.addCount[type] = (this.addCount[type] || 0) + 1;
    }

    removeEventListener(type, fn) {
        if (this.listeners.has(type)) this.listeners.get(type).delete(fn);
        this.removeCount[type] = (this.removeCount[type] || 0) + 1;
    }

    dispatchEvent(evt) {
        const set = this.listeners.get(evt.type);
        if (set) {
            for (const fn of [...set]) fn(evt);
        }
    }
}

function createStorage() {
    const store = new Map();
    return {
        getItem(k) {
            return store.has(k) ? store.get(k) : null;
        },
        setItem(k, v) {
            store.set(k, String(v));
        },
        removeItem(k) {
            store.delete(k);
        },
        clear() {
            store.clear();
        }
    };
}

function createSandbox(document, extra = {}) {
    const localStorage = createStorage();
    const timers = [];
    const context = {
        document,
        localStorage,
        console,
        confirm: () => true,
        setTimeout(fn) {
            timers.push(fn);
            return timers.length;
        },
        clearTimeout() {},
        Blob: function FakeBlob(parts, opts) {
            this.parts = parts;
            this.opts = opts;
        },
        URL: {
            createObjectURL: () => 'blob:fake',
            revokeObjectURL: () => {}
        },
        i18n: { t: () => '' },
        ...extra
    };
    context.window = context;
    context.globalThis = context;
    vm.createContext(context);
    return { context, windowObj: context, localStorage, flushTimers: () => { while (timers.length) timers.shift()(); } };
}

test('Batch 2 markup & CSS contracts for Export, POS Function Locks, and Backup/Restore', () => {
    const modalPrint = read('modal_print.html');
    const hubHtml = read('view_dashboard_hub.html');
    const modalSettings = read('modal_settings.html');
    const cssComponents = read('css_components.html');
    const cssMobile = read('css_mobile.html');

    // #exportModal contracts
    const exportSection = extractBetween(modalPrint, 'id="exportModal"', '<div id="tagModal"', false);
    assert.ok(exportSection.includes('erp-dynamic-modal'));
    assert.ok(exportSection.includes('erp-modal-panel'));
    assert.ok(exportSection.includes('data-i18n="pos.print_modal.export_title"'));
    assert.ok(exportSection.includes('data-i18n="pos.print_modal.export_excel"'));
    assert.ok(exportSection.includes('data-i18n="pos.print_modal.save_pdf"'));
    assert.ok(!exportSection.includes('i18n.t('), '#exportModal must use data-i18n + Vietnamese fallback text rather than raw i18n.t(...)');
    assert.ok(exportSection.includes('id="exportModalItemSummary"'));
    assert.ok(exportSection.includes('id="exportModalBranchSummary"'));
    assert.ok(exportSection.includes('id="exportModalTotalSummary"'));
    assert.ok(exportSection.includes('downloadExcel()'));
    assert.ok(exportSection.includes("openPrintModal('a4')"));
    assert.ok(exportSection.includes('closeExportModal()'));

    // #posFunctionLocksModal contracts
    const posLocksSection = extractBetween(hubHtml, 'id="posFunctionLocksModal"', '<div id="userManualModal"', false);
    assert.ok(posLocksSection.includes('hub-perm-modal-box'));
    assert.ok(posLocksSection.includes('id="posLockTargetUser"'));
    assert.ok(posLocksSection.includes('id="posLockSearchInput"'));
    assert.ok(posLocksSection.includes('id="posModalManagerPin"'));
    assert.ok(posLocksSection.includes('id="posModalPinEyeIcon"'));
    assert.ok(posLocksSection.includes('savePosModalPinOnly()'));
    assert.ok(posLocksSection.includes('id="posLockStateFilterGroup"'));
    assert.ok(posLocksSection.includes('id="posLockStatsBadge"'));
    assert.ok(posLocksSection.includes('id="posFunctionGroupsContainer"'));
    assert.ok(posLocksSection.includes('savePosFunctionLocks()'));
    assert.ok(posLocksSection.includes('#14532d'));
    assert.ok(posLocksSection.includes("closeHubModal('posFunctionLocksModal')"));

    // #backupRestoreModal contracts (must fix hidden #localSnapshotsTableBody & 6 metadata IDs)
    const backupSection = extractBetween(modalSettings, 'id="backupRestoreModal"', '<div id="auditLogModal"', false);
    for (const reqId of [
        'backupKpiProducts',
        'backupKpiBranches',
        'backupKpiSnapshots',
        'backupKpiLastBackup',
        'backupDropzone',
        'backupFileInspectionBox',
        'inspFileName',
        'inspFileMeta',
        'restoreFileDate',
        'restoreFileCreator',
        'restoreFileVersion',
        'restoreProductCount',
        'restoreBranchCount',
        'restoreChecksumDisplay',
        'restoreConfirmPin',
        'restorePinEyeIcon',
        'hotSnapshotsListContainer',
        'localSnapshotsTableBody',
        'hotSnapshotCountBadge'
    ]) {
        assert.ok(backupSection.includes(`id="${reqId}"`), `Expected #${reqId} inside #backupRestoreModal`);
    }
    const tableContainer = extractBetween(backupSection, 'id="hotSnapshotsListContainer"', '</div>\n    </div>', false);
    assert.ok(tableContainer.includes('id="localSnapshotsTableBody"'), '#localSnapshotsTableBody must be inside #hotSnapshotsListContainer');

    // CSS contracts
    assert.ok(cssComponents.includes('#exportModal'));
    assert.ok(cssComponents.includes('.pos-locks-table-wrap'));
    assert.ok(cssComponents.includes('.pos-action-card'));
    assert.ok(cssComponents.includes('.pos-state-segmented'));
    assert.ok(cssComponents.includes('.pos-locks-matrix-scroll'));
    assert.ok(cssComponents.includes('#posFunctionLocksModal .pos-locks-controls .grid > div'));
    assert.ok(cssComponents.includes('#posFunctionLocksModal .hub-perm-group-header'));
    assert.ok(modalSettings.includes('#posFunctionLocksModal'));
    assert.ok(modalSettings.includes('#backupRestoreModal'));
    assert.ok(modalSettings.includes('body:not(.light-mode) .mq-fullscreen-modal .mq-label'));

    for (const sel of ['#exportModal', '#posFunctionLocksModal', '#backupRestoreModal']) {
        assert.ok(cssMobile.includes(sel), `css_mobile.html must cover mobile rules for ${sel}`);
    }
});

test('openExportModal populates live summary and closeExportModal removes Escape listener safely', () => {
    const authSrc = read('js_module_auth.html');
    const exportCode = extractBetween(authSrc, 'function openExportModal()', 'window.closeExportModal = closeExportModal;');

    const doc = new FakeDocument();
    const modal = doc.ensure('exportModal', 'div');
    const itemSum = doc.ensure('exportModalItemSummary', 'div');
    const branchSum = doc.ensure('exportModalBranchSummary', 'div');
    const totalSum = doc.ensure('exportModalTotalSummary', 'div');
    const grandTotal = doc.ensure('grandTotal', 'div');
    grandTotal.textContent = '1.250.000 đ';
    const locSel = doc.ensure('locationSelect', 'select');
    const opt = doc.createElement('option');
    opt.text = 'Giá HCM';
    opt.textContent = 'Giá HCM';
    locSel.appendChild(opt);
    locSel.selectedIndex = 0;

    const { context, windowObj } = createSandbox(doc);
    windowObj.tableData = [
        { code: 'SP01', quantity: 2 },
        { code: 'SP02', quantity: 3 }
    ];
    vm.runInContext(exportCode, context);

    assert.equal(typeof windowObj.openExportModal, 'function');
    assert.equal(typeof windowObj.closeExportModal, 'function');

    windowObj.openExportModal();
    assert.equal(modal.style.display, 'flex');
    assert.equal(itemSum.textContent, '2 dòng · 5 SL');
    assert.equal(branchSum.textContent, 'Giá HCM');
    assert.equal(totalSum.textContent, '1.250.000 đ');
    assert.equal(doc.addCount.keydown, 1);

    // Pressing Escape must close modal and remove listener without throwing when #barcodeInput is absent
    doc.dispatchEvent({ type: 'keydown', key: 'Escape' });
    assert.equal(modal.style.display, 'none');
    assert.equal(doc.removeCount.keydown, 1);
});

test('POS Function Locks matrix, catalog icons, CARD_TO_MODAL_MAP, filter & save lifecycle', () => {
    const authSrc = read('js_module_auth.html');
    const locksCode = extractBetween(
        authSrc,
        'const RPOS_FUNCTIONS_CATALOG = [',
        'window.getPosActionAccess = getPosActionAccess;'
    );
    const locksExports = extractBetween(
        authSrc,
        'window.openPosFunctionLocksModal = openPosFunctionLocksModal;',
        'window.getAllPosFunctionLocks = getAllPosFunctionLocks;'
    );
    const cardMapCode = extractBetween(authSrc, 'const CARD_TO_MODAL_MAP = {', '};');

    const doc = new FakeDocument();
    doc.ensure('posFunctionLocksModal', 'div');
    doc.ensure('posLockTargetUser', 'select');
    doc.ensure('posModalManagerPin', 'input');
    doc.ensure('posLockSearchInput', 'input');
    doc.ensure('posLockStatsText', 'span');

    const filterGroup = doc.ensure('posLockStateFilterGroup', 'div');
    filterGroup.innerHTML = [
        '<button type="button" class="pos-filter-tab is-active" data-state-filter="all">Tất cả</button>',
        '<button type="button" class="pos-filter-tab" data-state-filter="open">Tự do</button>',
        '<button type="button" class="pos-filter-tab" data-state-filter="pin">Cần PIN</button>',
        '<button type="button" class="pos-filter-tab" data-state-filter="locked">Cấm</button>'
    ].join('');

    const container = doc.ensure('posFunctionGroupsContainer', 'div');

    const closedModals = [];
    const toasts = [];
    const { context, windowObj, localStorage } = createSandbox(doc, {
        isUserAdmin: () => true,
        isRposAdminUser: () => true,
        updateRposTilesLockBadges: () => {},
        getStoreAccountsForPermissionsList: () => [{ dept: 'RGSTBP', name: 'Annam Gourmet', username: 'rgstbp' }],
        SYSTEM_USERS_DATABASE: [{ username: 'cashier01', name: 'Thu ngân 1', role: 'staff' }],
        showToast: (msg, type) => toasts.push({ msg, type }),
        SequentialModalManager: {
            canOpenDirectly: () => true,
            notifyOpened: () => {},
            notifyClosed: (id) => closedModals.push(`notify:${id}`)
        },
        closeHubModal: (id) => {
            const el = doc.getElementById(id);
            if (el) el.style.display = 'none';
            closedModals.push(`closeHub:${id}`);
        }
    });

    vm.runInContext(`${locksCode}\n${locksExports}\n${cardMapCode}\nwindow.__CARD_MAP = CARD_TO_MODAL_MAP;\nwindow.__CATALOG = RPOS_FUNCTIONS_CATALOG;`, context);

    // 1. Validate fixed FA6 icon for vat_invoice & CARD_TO_MODAL_MAP accounting entries
    const allItems = windowObj.__CATALOG.flatMap((g) => g.items);
    const vatItem = allItems.find((it) => it.id === 'vat_invoice');
    assert.ok(vatItem, 'vat_invoice item must exist in RPOS_FUNCTIONS_CATALOG');
    assert.equal(vatItem.icon, 'fa-solid fa-file-invoice-dollar');

    for (const [cardKey, modalId] of [
        ['daily_financials', 'accountingDailyFinancialsModal'],
        ['cash_book', 'accountingCashBookModal'],
        ['receipts', 'accountingReceiptsModal'],
        ['payments', 'accountingPaymentsModal'],
        ['bank_statement', 'accountingBankStatementModal'],
        ['shift_reconcile', 'accountingShiftReconcileModal']
    ]) {
        assert.equal(windowObj.__CARD_MAP[cardKey], modalId);
    }

    // 2. Render matrix into #posFunctionGroupsContainer
    windowObj.openPosFunctionLocksModal();
    assert.equal(doc.getElementById('posFunctionLocksModal').style.display, 'flex');
    const cards = container.querySelectorAll('.pos-action-card');
    assert.ok(cards.length >= 20, `Expected full POS catalog rendered, got ${cards.length}`);
    assert.ok(container.querySelectorAll('.pos-locks-table-wrap').length >= 1, 'Expected structured matrix table wrapper');

    // 3. Change action state and filter by state + query
    windowObj.setPosActionState('vat_invoice', 'pin');
    const vatCard = doc.getElementById('posActionCard-vat_invoice');
    assert.equal(vatCard.getAttribute('data-state'), 'pin');

    windowObj.setPosLockStateFilter('pin');
    const pinCards = container.querySelectorAll('.pos-action-card');
    const openOnly = pinCards.find((c) => c.getAttribute('data-state') === 'open');
    if (openOnly) {
        assert.ok(openOnly.classList.contains('hidden'), 'Non-matching state card should be hidden by filter');
    }
    assert.ok(!vatCard.classList.contains('hidden'), 'Matching PIN card should remain visible');

    // Unmatched search term reveals #posLocksEmptyFilterMsg
    const searchEl = doc.getElementById('posLockSearchInput');
    searchEl.value = '___unmatched_xyz___';
    windowObj.filterPosFunctionItems(searchEl.value);
    const emptyMsg = doc.getElementById('posLocksEmptyFilterMsg');
    assert.ok(emptyMsg, '#posLocksEmptyFilterMsg must be rendered');
    assert.ok(!emptyMsg.classList.contains('hidden'), 'Empty filter banner must show when no items match');

    // 4. Save persists to localStorage and invokes closeHubModal
    windowObj.savePosFunctionLocks();
    const saved = JSON.parse(localStorage.getItem('rpos_function_locks'));
    assert.equal(saved.all_users.vat_invoice, 'pin');
    assert.deepEqual(closedModals, ['closeHub:posFunctionLocksModal']);
    assert.ok(toasts.some((t) => t.type === 'success'));
});

test('closeAccountingModal notifies SequentialModalManager when closing accounting modals', () => {
    const accSrc = read('js_module_accounting.html');
    const closeCode = extractBetween(accSrc, 'function openAccountingModal(modalId)', 'window.closeAccountingModal = closeAccountingModal;');

    const doc = new FakeDocument();
    const accModal = doc.ensure('accountingDailyFinancialsModal', 'div');
    accModal.style.display = 'flex';
    const notified = [];

    const { context, windowObj } = createSandbox(doc, {
        SequentialModalManager: { notifyClosed: (id) => notified.push(id) }
    });
    vm.runInContext(closeCode, context);

    windowObj.closeAccountingModal('accountingDailyFinancialsModal');
    assert.equal(accModal.style.display, 'none');
    assert.deepEqual(notified, ['accountingDailyFinancialsModal']);
});

test('Backup & Restore renders snapshots into #localSnapshotsTableBody, inspects JSON safely without TypeError, and executes PIN-verified restore', () => {
    const settingsSrc = read('js_module_settings.html');
    const backupCode = extractBetween(
        settingsSrc,
        '// 4. SAO LƯU & PHỤC HỒI HỆ THỐNG ERP (BACKUP & DISASTER RECOVERY)',
        'window.executeSystemRestore = executeSystemRestore;'
    );

    const doc = new FakeDocument();
    for (const id of [
        'backupRestoreModal',
        'backupKpiProducts',
        'backupKpiBranches',
        'backupKpiSnapshots',
        'backupKpiLastBackup',
        'hotSnapshotCountBadge',
        'backupFileInspectionBox',
        'inspFileName',
        'inspFileMeta',
        'restoreFileDate',
        'restoreFileCreator',
        'restoreFileVersion',
        'restoreProductCount',
        'restoreBranchCount',
        'restoreChecksumDisplay',
        'restoreConfirmPin',
        'restorePinEyeIcon'
    ]) {
        doc.ensure(id, id === 'restoreConfirmPin' ? 'input' : 'div');
    }
    doc.getElementById('backupFileInspectionBox').classList.add('hidden');
    doc.ensure('localSnapshotsTableBody', 'tbody');

    const hubReturned = [];
    const toasts = [];
    const samplePayload = {
        metadata: {
            timestamp: '2026-11-21T10:00:00.000Z',
            creator: 'Admin QA',
            version: 'ERP-Dynamic-4.2',
            checksum: 'SHA256-ABCD1234'
        },
        productCount: 2,
        branches: [{ code: 'HN', name: 'Ha Noi' }],
        vatTaxConfig: { vatRate: 8 }
    };

    function FakeFileReader() {}
    FakeFileReader.prototype.readAsText = function () {
        if (this.onload) {
            this.onload({ target: { result: JSON.stringify(samplePayload) } });
        }
    };

    const { context, windowObj, localStorage, flushTimers } = createSandbox(doc, {
        FileReader: FakeFileReader,
        getAllUsers: () => [{ username: 'admin' }],
        loadBranches: () => JSON.parse(localStorage.getItem('erp_branches_config') || '[]'),
        getStoredVatTaxConfig: () => JSON.parse(localStorage.getItem('erp_vat_tax_settings') || '{}'),
        getStoredAuditLogs: () => [],
        logAuditEvent: () => {},
        SequentialModalManager: {
            canOpenDirectly: () => true,
            notifyOpened: () => {},
            notifyClosed: (id) => hubReturned.push(`notify:${id}`)
        },
        showToast: (msg, type) => toasts.push({ msg, type }),
        closeCurrentSettingsModalAndReturnHub: () => {
            doc.getElementById('backupRestoreModal').style.display = 'none';
            hubReturned.push(true);
        }
    });
    localStorage.setItem('allProducts', JSON.stringify([{ code: 'P1' }]));
    localStorage.setItem('erp_branches_config', JSON.stringify([{ code: 'HN' }, { code: 'HCM' }]));
    localStorage.setItem('rpos_manager_pin', '8888');

    vm.runInContext(backupCode, context);

    // 1. Open modal -> populates KPIs without throwing
    windowObj.openBackupRestoreModal();
    assert.equal(doc.getElementById('backupRestoreModal').style.display, 'flex');

    // 2. Create & render hot snapshot into #localSnapshotsTableBody
    windowObj.createHotSnapshot();
    const tbody = doc.getElementById('localSnapshotsTableBody');
    const rows = tbody.querySelectorAll('tr');
    assert.ok(rows.length >= 1, 'Expected snapshot row rendered in #localSnapshotsTableBody');
    assert.ok(!tbody.innerHTML.includes('Chưa có bản chụp nóng'), 'Expected snapshot entry rather than empty message');

    // Delete snapshot
    windowObj.deleteSnapshot(0);
    const afterDeleteText = `${tbody.innerHTML} ${tbody.textContent}`;
    assert.ok(afterDeleteText.includes('Chưa có bản chụp') || tbody.querySelectorAll('tr').length === 1);

    // 3. Inspect valid JSON backup -> all 6+ metadata IDs populated without TypeError
    windowObj.handleBackupFileSelect({
        files: [{ name: 'erp_backup_qa.json', size: 4096 }]
    });
    assert.ok(!doc.getElementById('backupFileInspectionBox').classList.contains('hidden'));
    assert.equal(doc.getElementById('inspFileName').textContent, 'erp_backup_qa.json');
    assert.equal(doc.getElementById('restoreFileCreator').textContent, 'Admin QA');
    assert.equal(doc.getElementById('restoreProductCount').textContent, '2 SP');
    assert.equal(doc.getElementById('restoreBranchCount').textContent, '1 chi nhánh');
    assert.ok(doc.getElementById('restoreChecksumDisplay').textContent.includes('SHA256-ABCD1234'));

    // 4. Restore with wrong PIN must be rejected; correct PIN succeeds & closes cleanly
    doc.getElementById('restoreConfirmPin').value = '0000';
    windowObj.executeSystemRestore();
    assert.equal(hubReturned.length, 0);

    doc.getElementById('restoreConfirmPin').value = '8888';
    windowObj.executeSystemRestore();
    flushTimers();
    assert.equal(hubReturned.length, 1);
    assert.equal(doc.getElementById('backupRestoreModal').style.display, 'none');
    assert.equal(JSON.parse(localStorage.getItem('erp_vat_tax_settings')).vatRate, 8);
});
