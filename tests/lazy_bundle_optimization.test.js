const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const zlib = require('node:zlib');

const root = path.resolve(__dirname, '..');

function extractScriptFromHtml(filePath) {
  const html = fs.readFileSync(filePath, 'utf8');
  const scripts = [...html.matchAll(/<script(?![^>]*src=)(?![^>]*application\/json)[^>]*>([\s\S]*?)<\/script>/gi)];
  assert.ok(scripts.length > 0, `Expected inline script in ${filePath}`);
  return scripts.map((m) => m[1]).join('\n');
}

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); },
    clear() { map.clear(); },
  };
}

test('build_gas pipeline builds dist-gas under target budget and reduces doGet payload', async () => {
  const { build } = require(path.join(root, 'scripts', 'build_gas.cjs'));
  const result = await build();

  const distDir = path.join(root, 'dist-gas');
  assert.ok(fs.existsSync(path.join(distDir, 'appsscript.json')));
  assert.ok(fs.existsSync(path.join(distDir, 'code.gs')));
  assert.ok(fs.existsSync(path.join(distDir, 'index.html')));
  assert.ok(result.minTotal < 6.0 * 1024 * 1024, `Expected dist-gas < 6 MB, got ${(result.minTotal / 1024 / 1024).toFixed(2)} MB`);

  // Verify GZ1 encoded lazy partial uses GAS-safe <script type="application/json"> container (not HTML comments) and round-trips cleanly
  const enGz = fs.readFileSync(path.join(distDir, 'i18n_en.html'), 'utf8');
  const enGzMatch = enGz.match(/^<script type="application\/json">(\{"gz1":"[A-Za-z0-9+/=]+"})<\/script>$/);
  assert.ok(enGzMatch, 'Expected dist-gas/i18n_en.html to wrap GZ1 JSON inside <script type="application/json">');
  const enGzObj = JSON.parse(enGzMatch[1]);
  const decodedEn = zlib.gunzipSync(Buffer.from(enGzObj.gz1, 'base64')).toString('utf8');
  assert.match(decodedEn, /^<script type="application\/json" id="i18n-data-en">/);

  const viGz = fs.readFileSync(path.join(distDir, 'i18n_vi.html'), 'utf8');
  const viGzMatch = viGz.match(/^<script type="application\/json">(\{"gz1":"[A-Za-z0-9+/=]+"})<\/script>$/);
  assert.ok(viGzMatch, 'Expected the synchronous Vietnamese dictionary to be gzip-packed for deployment');
  const decodedVi = zlib.gunzipSync(Buffer.from(JSON.parse(viGzMatch[1]).gz1, 'base64')).toString('utf8');
  assert.match(decodedVi, /^<script type="application\/json" id="i18n-data-vi">/);

  // Verify simulated doGet() HTML size with lazyInclude -> '' is much smaller than root raw
  const distIndex = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
  const tailwindPartial = fs.readFileSync(path.join(distDir, 'css_tailwind.html'), 'utf8');
  const tailwindPayloadMatch = tailwindPartial.match(
    /<script type="application\/json" id="tailwind-css-data">(\{"gz1":"[A-Za-z0-9+/=]+"\})<\/script>/
  );
  assert.ok(tailwindPayloadMatch, 'Expected compiled Tailwind CSS to be embedded as a gzipped payload');
  const compiledTailwindCss = zlib.gunzipSync(
    Buffer.from(JSON.parse(tailwindPayloadMatch[1]).gz1, 'base64')
  ).toString('utf8');
  assert.match(compiledTailwindCss, /\.flex\{display:flex\}/);
  assert.doesNotMatch(distIndex, /cdn\.tailwindcss\.com/);

  const tailwindLoader = tailwindPartial.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(tailwindLoader, 'Expected a client-side Tailwind CSS loader');
  let injectedStyle;
  const cssInjected = new Promise((resolve) => {
    const document = {
      getElementById() {
        return { textContent: tailwindPayloadMatch[1] };
      },
      createElement() {
        return {};
      },
      head: {
        appendChild(style) {
          injectedStyle = style;
          resolve();
        }
      }
    };
    vm.runInNewContext(tailwindLoader[1], {
      document,
      atob,
      Blob,
      Response,
      DecompressionStream,
      Uint8Array,
      console
    });
  });
  await Promise.race([
    cssInjected,
    new Promise((_, reject) => setTimeout(() => reject(new Error('Tailwind CSS decompression timed out')), 2000))
  ]);
  assert.match(injectedStyle.textContent, /\.flex\{display:flex\}/);

  const doGetHtml = distIndex
    .replace(/<\?!=\s*include\(['"]([^'"]+)['"]\);\s*\?>/g, (_, name) => fs.readFileSync(path.join(distDir, `${name}.html`), 'utf8'))
    .replace(/<\?!=\s*lazyInclude\(['"][^'"]+['"]\);\s*\?>/g, '');
  assert.ok(
    Buffer.byteLength(doGetHtml, 'utf8') < 4.6 * 1024 * 1024,
    `Expected simulated initial doGet HTML < 4.6 MB, got ${(Buffer.byteLength(doGetHtml, 'utf8') / 1024 / 1024).toFixed(2)} MB`
  );
  assert.doesNotMatch(doGetHtml, /id="i18n-data-en"/);
  assert.doesNotMatch(doGetHtml, /id="i18n-data-fr"/);
  assert.doesNotMatch(doGetHtml, /id="loungeWorkspaceLayer"/);
  assert.doesNotMatch(doGetHtml, /id="i18n-data-vi"/);
  assert.match(doGetHtml, /"gz1":"[A-Za-z0-9+/=]+"/);
  assert.match(doGetHtml, /id="lazy-modal-host"/);
});

test('code.gs lazy server endpoints validate whitelists, survive HTML comment stripping, and decode GZ1 payloads', () => {
  const codeGs = fs.readFileSync(path.join(root, 'code.gs'), 'utf8');
  const start = codeGs.indexOf('function include(filename)');
  const end = codeGs.indexOf('function extractSpreadsheetId', start);
  assert.ok(start >= 0 && end > start);

  const wrapGzScript = (html) => {
    const b64 = zlib.gzipSync(Buffer.from(html, 'utf8')).toString('base64');
    return `<script type="application/json">{"gz1":"${b64}"}</script>\n`;
  };
  const fileMap = {
    modal_sales: wrapGzScript('<div id="salesCustomersModal">Sales</div>'),
    modal_activation_admin: wrapGzScript('<div id="softwareLicenseAdminModal">License admin</div>'),
    i18n_vi: wrapGzScript('<script type="application/json" id="i18n-data-vi">{"hello":"Xin chào"}</script>'),
    i18n_en: wrapGzScript('<script type="application/json" id="i18n-data-en">{"hello":"Hello"}</script>'),
    user_manual: wrapGzScript('<html>Manual</html>'),
    modal_reports: '<!--GZ1:' + zlib.gzipSync(Buffer.from('<div id="reportsTimeRevenueModal">Reports</div>', 'utf8')).toString('base64') + '-->',
    modal_warehouse: '',
  };

  const context = vm.createContext({
    HtmlService: {
      // Simulate live GAS HtmlService stripping HTML comments on createHtmlOutputFromFile
      createHtmlOutputFromFile(name) {
        const raw = fileMap[name] || '';
        return { getContent: () => raw.replace(/<!--[\s\S]*?-->/g, '') };
      },
      createTemplateFromFile(name) {
        return { getRawContent: () => fileMap[name] || '' };
      },
    },
    Utilities: {
      base64Decode(b64) { return Buffer.from(b64, 'base64'); },
      newBlob(bytes, type) { return { bytes, type }; },
      ungzip(blob) {
        assert.equal(blob.type, 'application/x-gzip');
        const out = zlib.gunzipSync(blob.bytes);
        return { getDataAsString: () => out.toString('utf8') };
      },
    },
  });

  vm.runInContext(codeGs.slice(start, end), context);
  assert.equal(context.include('i18n_vi'), fileMap.i18n_vi);
  assert.equal(context.lazyInclude('modal_sales'), '');
  assert.equal(context.getModalPartial('modal_sales'), '<div id="salesCustomersModal">Sales</div>');
  assert.equal(context.getModalPartial('modal_activation_admin'), '<div id="softwareLicenseAdminModal">License admin</div>');
  assert.equal(context.getModalPartial('modal_reports'), '<div id="reportsTimeRevenueModal">Reports</div>');
  assert.equal(context.getI18nDictionary('vi'), '{"hello":"Xin chào"}');
  assert.equal(context.getI18nDictionary('en'), '{"hello":"Hello"}');
  assert.equal(context.getUserManualHtml(), '<html>Manual</html>');
  assert.throws(() => context.getModalPartial('modal_warehouse'), /Empty modal partial payload/);
  assert.throws(() => context.getModalPartial('../secret'), /Unsupported modal partial/);
  assert.throws(() => context.getI18nDictionary('de'), /Unsupported language/);
});

test('i18n engine loads vi synchronously and lazy-loads en via GAS + sessionStorage on setLanguage', async () => {
  const i18nScript = extractScriptFromHtml(path.join(root, 'js_module_i18n.html'));
  const sessionStorage = makeMemoryStorage();
  const localStorage = makeMemoryStorage();
  const calls = [];
  const fetchCalls = [];
  const dispatched = [];

  const elements = new Map([
    ['i18n-data-vi', { textContent: JSON.stringify({ greeting: 'Xin chào', only_vi: 'Chỉ VI' }) }],
  ]);

  function makeContext(failDictionary = false) {
    const ctx = vm.createContext({
      localStorage,
      sessionStorage,
      CustomEvent: class CustomEvent { constructor(type, init = {}) { this.type = type; this.detail = init.detail; } },
      MutationObserver: class MutationObserver { observe() {} },
      Node: { ELEMENT_NODE: 1, TEXT_NODE: 3 },
      document: {
        body: {},
        getElementById(id) { return elements.get(id) || null; },
        querySelectorAll() { return []; },
        addEventListener() {},
      },
      window: {
        addEventListener() {},
        dispatchEvent(ev) { dispatched.push(ev); },
      },
      google: {
        script: {
          run: {
            withSuccessHandler(fn) { this._ok = fn; return this; },
            withFailureHandler(fn) { this._err = fn; return this; },
            getI18nDictionary(lang) {
              calls.push(lang);
              if (failDictionary) {
                this._err(new Error('Dictionary endpoint unavailable'));
              } else {
                this._ok(JSON.stringify({ greeting: 'Hello', only_vi: 'EN value' }));
              }
            },
          },
        },
      },
      fetch(url) {
        fetchCalls.push(url);
        return Promise.resolve({ ok: false, status: 404 });
      },
      console: { warn() {}, error() {}, log() {} },
    });
    ctx.window.document = ctx.document;
    return ctx;
  }

  const ctx = makeContext();
  vm.runInContext(i18nScript + '\nthis.__i18n = i18n;', ctx);
  await ctx.__i18n.init();

  assert.equal(calls.length, 0, 'Should not fetch en or fr on initial vi startup');
  assert.equal(ctx.__i18n.currentLang, 'vi');
  assert.equal(ctx.__i18n.t('greeting'), 'Xin chào');

  await ctx.__i18n.setLanguage('en');
  assert.deepEqual(calls, ['en']);
  assert.equal(ctx.__i18n.currentLang, 'en');
  assert.equal(ctx.__i18n.t('greeting'), 'Hello');
  assert.ok(sessionStorage.getItem('quickapp_i18n_dict_en'), 'en dictionary should be cached in sessionStorage');

  // Re-initialize in fresh context with same sessionStorage: should hit cache with 0 server calls
  localStorage.setItem('quickapp_language', 'en');
  const ctx2 = makeContext();
  vm.runInContext(i18nScript + '\nthis.__i18n = i18n;', ctx2);
  await ctx2.__i18n.init();
  assert.deepEqual(calls, ['en'], 'Second init should read en from sessionStorage without extra server calls');
  assert.equal(ctx2.__i18n.currentLang, 'en');
  assert.equal(ctx2.__i18n.t('greeting'), 'Hello');

  sessionStorage.removeItem('quickapp_i18n_dict_en');
  localStorage.setItem('quickapp_language', 'vi');
  const failedContext = makeContext(true);
  vm.runInContext(i18nScript + '\nthis.__i18n = i18n;', failedContext);
  await failedContext.__i18n.init();
  await failedContext.__i18n.setLanguage('en');
  assert.equal(failedContext.__i18n.currentLang, 'vi');
  assert.deepEqual(fetchCalls, [], 'GAS dictionary failures must not trigger missing relative JSON requests');
});

test('LazyModalManager fetches domain modal on demand, wraps opener, and caches in sessionStorage', async () => {
  const coreScript = extractScriptFromHtml(path.join(root, 'js_core.html'));
  const start = coreScript.indexOf('const LAZY_MODAL_REGISTRY =');
  assert.ok(start >= 0, 'LAZY_MODAL_REGISTRY missing from js_core.html');
  const lazySection = coreScript.slice(start);

  const sessionStorage = makeMemoryStorage();
  const domById = new Map();
  const hostChildren = [];
  domById.set('lazy-modal-host', {
    id: 'lazy-modal-host',
    appendChild(node) {
      hostChildren.push(node);
      if (node.innerHTML.includes('id="salesCustomersModal"')) {
        domById.set('salesCustomersModal', { id: 'salesCustomersModal', style: {} });
      }
    },
  });

  const serverCalls = [];
  const modalLoadedEvents = [];
  let openerInvocations = 0;

  const ctx = vm.createContext({
    sessionStorage,
    setTimeout,
    clearTimeout,
    addEventListener() {},
    CustomEvent: class CustomEvent { constructor(type, init = {}) { this.type = type; this.detail = init.detail; } },
    document: {
      readyState: 'complete',
      body: { appendChild() {} },
      getElementById(id) { return domById.get(id) || null; },
      createElement() { return { dataset: {}, innerHTML: '' }; },
      addEventListener() {},
    },
    i18n: { applyTranslations() {} },
    google: {
      script: {
        run: {
          withSuccessHandler(fn) { this._ok = fn; return this; },
          withFailureHandler(fn) { this._err = fn; return this; },
          getModalPartial(name) {
            serverCalls.push(name);
            this._ok('<div id="salesCustomersModal">Sales UI</div>');
          },
        },
      },
    },
    console: { warn() {}, error() {}, log() {} },
  });
  ctx.window = ctx;
  ctx.window.dispatchEvent = (ev) => {
    if (ev && ev.type === 'quickapp:modal-loaded') modalLoadedEvents.push(ev.detail.modalKey);
  };
  ctx.openSalesOrdersModal = function (arg) {
    assert.ok(domById.has('salesCustomersModal'), 'Modal DOM must be injected before opener runs');
    openerInvocations += 1;
    return `opened:${arg}`;
  };

  vm.runInContext(lazySection, ctx);

  // First call lazy-loads modal_sales via GAS and then runs original opener
  await ctx.openSalesOrdersModal('SO-1');
  assert.deepEqual(serverCalls, ['modal_sales']);
  assert.deepEqual(modalLoadedEvents, ['modal_sales']);
  assert.equal(openerInvocations, 1);
  assert.ok(sessionStorage.getItem('quickapp_modal_html_v1_modal_sales'));

  // Second call finds sentinel #salesCustomersModal in DOM and runs synchronously without server call
  const syncRet = ctx.openSalesOrdersModal('SO-2');
  assert.equal(syncRet, 'opened:SO-2');
  assert.deepEqual(serverCalls, ['modal_sales']);
  assert.equal(openerInvocations, 2);

  // Empty or invalid partial response rejects cleanly with error toast and does not cache invalid HTML
  const toasts = [];
  const ctxFail = vm.createContext({
    sessionStorage: makeMemoryStorage(),
    setTimeout,
    clearTimeout,
    addEventListener() {},
    CustomEvent: class CustomEvent { constructor(type, init = {}) { this.type = type; this.detail = init.detail; } },
    document: {
      readyState: 'complete',
      body: { appendChild() {} },
      getElementById(id) { return id === 'lazy-modal-host' ? { id, appendChild() {}, removeChild() {} } : null; },
      createElement() { return { dataset: {}, innerHTML: '', remove() {} }; },
      addEventListener() {},
    },
    i18n: { applyTranslations() {} },
    showToast(msg, type) { toasts.push({ msg, type }); },
    google: {
      script: {
        run: {
          withSuccessHandler(fn) { this._ok = fn; return this; },
          withFailureHandler(fn) { this._err = fn; return this; },
          getModalPartial() { this._ok(''); },
        },
      },
    },
    console: { warn() {}, error() {}, log() {} },
  });
  ctxFail.window = ctxFail;
  ctxFail.window.dispatchEvent = () => {};
  vm.runInContext(lazySection, ctxFail);

  const emptyOk = await ctxFail.ensureModalLoaded('modal_settings');
  assert.equal(emptyOk, false);
  assert.equal(ctxFail.sessionStorage.getItem('quickapp_modal_html_v1_modal_settings'), null);
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].type, 'error');
});

test('handleSubModuleClick opens inline cards immediately and preloads lazy modals including inventory', () => {
  const authHtml = fs.readFileSync(path.join(root, 'js_module_auth.html'), 'utf8');
  const hubStart = authHtml.indexOf('const HUB_MODULES_CONFIG =');
  const hubEnd = authHtml.indexOf('\n    };', hubStart) + 7;
  const fnStart = authHtml.indexOf('function handleSubModuleClick(');
  const fnEnd = authHtml.indexOf('function handleSubmoduleHeaderAction(');
  assert.ok(hubStart > 0 && hubEnd > hubStart && fnStart > 0 && fnEnd > fnStart);

  const ensureCalls = [];
  const openedActions = [];
  const ctx = vm.createContext({
    currentUser: { username: 'admin', role: 'admin', name: 'Admin' },
    isUserAdmin: () => true,
    isSubmoduleUnlockedForUser: () => true,
    ensureModalLoaded(modalKey, cb) {
      ensureCalls.push(modalKey);
      if (typeof cb === 'function') cb();
      return Promise.resolve(true);
    },
    openModule: (m) => openedActions.push(`openModule:${m}`),
    openDeliveryModal: () => openedActions.push('openDeliveryModal'),
    openStockTakeModal: () => openedActions.push('openStockTakeModal'),
    openUserPermissionsModal: () => openedActions.push('openUserPermissionsModal'),
    openSettings: () => openedActions.push('openSettings'),
    openReleasedProductsDashboard: () => openedActions.push('openReleasedProductsDashboard'),
    openSalesCustomersModal: () => openedActions.push('openSalesCustomersModal'),
    window: {},
    showToast: () => {},
  });
  ctx.window = ctx;
  vm.runInContext(`${authHtml.slice(hubStart, hubEnd)}\n${authHtml.slice(fnStart, fnEnd)}`, ctx);

  ctx.handleSubModuleClick('sales', 'pos', false);
  ctx.handleSubModuleClick('inventory', 'delivery_note', false);
  ctx.handleSubModuleClick('settings', 'user_permissions', false);
  assert.deepEqual(ensureCalls, []);
  assert.deepEqual(openedActions, ['openModule:pos', 'openDeliveryModal', 'openUserPermissionsModal']);

  ctx.handleSubModuleClick('inventory', 'stock_audit', false);
  ctx.handleSubModuleClick('inventory', 'released_products', false);
  ctx.handleSubModuleClick('sales', 'customers', false);
  ctx.handleSubModuleClick('settings', 'system_settings', false);
  assert.deepEqual(ensureCalls, ['modal_warehouse', 'modal_released_products', 'modal_sales', 'modal_settings']);
});

test('dist-gas scripts are GAS-safe (no unescaped // in literals, <script>, non-ASCII, or syntax errors)', () => {
  const acorn = require('acorn');
  const distDir = path.join(root, 'dist-gas');
  const files = fs.readdirSync(distDir).filter((f) => /^js_.*\.html$/i.test(f));
  assert.ok(files.length > 0, 'Expected minified js_*.html files in dist-gas');

  for (const file of files) {
    const packedHtml = fs.readFileSync(path.join(distDir, file), 'utf8');
    const packedMatch = packedHtml.match(/^<script type="application\/json">(\{"gz1":"[A-Za-z0-9+/=]+"\})<\/script>$/);
    const html = packedMatch
      ? zlib.gunzipSync(Buffer.from(JSON.parse(packedMatch[1]).gz1, 'base64')).toString('utf8')
      : packedHtml;
    // HTML5 script scanning stops at the first </script (even inside JS strings)
    const lower = html.toLowerCase();
    const openIdx = lower.indexOf('<script');
    assert.ok(openIdx >= 0, `${file} should contain a <script> tag`);
    const contentStart = html.indexOf('>', openIdx) + 1;
    const closeIdx = lower.indexOf('</script', contentStart);
    assert.ok(closeIdx > contentStart, `${file} should contain a closing </script> tag`);
    const scriptBody = html.slice(contentStart, closeIdx);

    assert.equal(
      /[^\x00-\x7F]/.test(scriptBody),
      false,
      `${file} minified JS must contain ASCII-only characters for GAS HtmlService safety`
    );

    const ast = acorn.parse(scriptBody, { ecmaVersion: 'latest', sourceType: 'script' });
    const stack = [ast];
    while (stack.length > 0) {
      const node = stack.pop();
      if (!node || typeof node !== 'object') continue;
      if (node.type === 'Literal' && typeof node.value === 'string' && typeof node.raw === 'string') {
        assert.equal(
          /(^|[^\\])(\\\\)*\/\//.test(node.raw),
          false,
          `${file} has unescaped // inside string literal: ${node.raw.slice(0, 80)}`
        );
        assert.equal(
          /<\/?script\b/i.test(node.raw),
          false,
          `${file} has unescaped <script> tag inside string literal: ${node.raw.slice(0, 80)}`
        );
      } else if (node.type === 'TemplateElement' && node.value && typeof node.value.raw === 'string') {
        assert.equal(
          /(^|[^\\])(\\\\)*\/\//.test(node.value.raw),
          false,
          `${file} has unescaped // inside template literal: ${node.value.raw.slice(0, 80)}`
        );
        assert.equal(
          /<\/?script\b/i.test(node.value.raw),
          false,
          `${file} has unescaped <script> tag inside template literal: ${node.value.raw.slice(0, 80)}`
        );
      }
      for (const value of Object.values(node)) {
        if (Array.isArray(value)) {
          for (const item of value) {
            if (item && typeof item === 'object') stack.push(item);
          }
        } else if (value && typeof value === 'object' && typeof value.type === 'string') {
          stack.push(value);
        }
      }
    }

    assert.doesNotThrow(
      () => new vm.Script(scriptBody, { filename: file }),
      `${file} must parse cleanly as valid JS`
    );
  }
});

test('getModalPartialsBatch, warmLazyModules, vi translation skip, and IndexedDB caching work together cleanly', async () => {
  const codeGs = fs.readFileSync(path.join(__dirname, '..', 'code.gs'), 'utf8');
  const start = codeGs.indexOf('function include(filename)');
  const end = codeGs.indexOf('function extractSpreadsheetId', start);
  const partials = {
    modal_lounge: '<div id="loungeWorkspaceLayer">Lounge</div>',
    modal_sales: '<div id="salesCustomersModal">Sales</div>'
  };
  const context = {
    HtmlService: {
      createHtmlOutputFromFile(name) {
        const html = partials[name];
        if (html === undefined) throw new Error('Missing file ' + name);
        return { getContent: () => html };
      }
    },
    Utilities: {
      base64Decode: (b64) => Buffer.from(b64, 'base64'),
      newBlob: (bytes, mime) => ({ _bytes: bytes, mime }),
      ungzip: (blob) => ({ getDataAsString: () => Buffer.from(blob._bytes).toString('utf8') })
    }
  };
  vm.createContext(context);
  vm.runInContext(codeGs.slice(start, end), context);

  const batchRes = context.getModalPartialsBatch(['modal_lounge', 'modal_sales', 'modal_lounge']);
  assert.deepEqual({ ...batchRes }, {
    modal_lounge: '<div id="loungeWorkspaceLayer">Lounge</div>',
    modal_sales: '<div id="salesCustomersModal">Sales</div>'
  });
  assert.throws(() => context.getModalPartialsBatch(['modal_lounge', '../secret']), /Unsupported modal partial/);

  // Client warmLazyModules + vi skip + IDB read hit
  const coreScript = extractScriptFromHtml(path.join(__dirname, '..', 'js_core.html'));
  const lazyStart = coreScript.indexOf('const LAZY_MODAL_REGISTRY =');
  const lazySection = coreScript.slice(lazyStart);

  let translateCalls = 0;
  let batchCalls = [];
  let singleCalls = [];
  const domById = new Map();
  const makeNode = (tag) => ({
    tag,
    dataset: {},
    style: {},
    children: [],
    set innerHTML(val) {
      this._html = val;
      const re = /\bid\s*=\s*["']([^"']+)["']/gi;
      let m;
      while ((m = re.exec(val)) !== null) domById.set(m[1], { id: m[1] });
    },
    get innerHTML() { return this._html || ''; },
    appendChild(c) { this.children.push(c); return c; },
    remove() {}
  });

  const idbEntries = new Map([
    ['modal_warehouse', { key: 'modal_warehouse', sig: 'sig123', html: '<div id="warehouseVoucherListModal">IDB-WH</div>' }],
    ['modal_settings', { key: 'modal_settings', sig: 'stale_sig', html: '<div id="settingsModal">OLD</div>' }]
  ]);
  const mockIndexedDB = {
    open() {
      const req = {};
      setTimeout(() => {
        const db = {
          objectStoreNames: { contains: () => true },
          createObjectStore() {},
          transaction() {
            const tx = {
              objectStore() {
                return {
                  get(key) {
                    const greq = {};
                    setTimeout(() => { greq.result = idbEntries.get(key) || undefined; if (greq.onsuccess) greq.onsuccess(); }, 0);
                    return greq;
                  },
                  put(entry) {
                    idbEntries.set(entry.key, entry);
                    setTimeout(() => { if (tx.oncomplete) tx.oncomplete(); }, 0);
                  }
                };
              }
            };
            return tx;
          }
        };
        req.result = db;
        if (req.onsuccess) req.onsuccess();
      }, 0);
      return req;
    }
  };

  const sessionStorage = (() => {
    const m = new Map();
    return {
      getItem: (k) => (m.has(k) ? m.get(k) : null),
      setItem: (k, v) => m.set(k, String(v)),
      removeItem: (k) => m.delete(k)
    };
  })();

  const win = {
    indexedDB: mockIndexedDB,
    addEventListener() {},
    dispatchEvent() {}
  };
  const ctx = {
    window: win,
    document: {
      readyState: 'loading',
      body: makeNode('body'),
      addEventListener() {},
      querySelector: (sel) => (sel.includes('quickapp-build-sig') ? { content: 'sig123' } : null),
      getElementById: (id) => domById.get(id) || null,
      createElement: (tag) => makeNode(tag)
    },
    sessionStorage,
    i18n: {
      currentLang: 'vi',
      applyTranslations() { translateCalls++; }
    },
    google: {
      script: {
        get run() {
          return {
            _ok: null,
            _fail: null,
            withSuccessHandler(fn) { this._ok = fn; return this; },
            withFailureHandler(fn) { this._fail = fn; return this; },
            getModalPartial(name) {
              singleCalls.push(name);
              setTimeout(() => this._ok && this._ok(`<div id="${name === 'modal_sales' ? 'salesCustomersModal' : 'otherModal'}">Single</div>`), 0);
            },
            getModalPartialsBatch(names) {
              batchCalls.push(names);
              const out = {};
              names.forEach((n) => {
                if (n === 'modal_lounge') out[n] = '<div id="loungeWorkspaceLayer">L</div>';
                else if (n === 'modal_sales') out[n] = '<div id="salesCustomersModal">S</div>';
                else if (n === 'modal_settings') out[n] = '<div id="settingsModal">NEW-SETTINGS</div>';
              });
              setTimeout(() => this._ok && this._ok(out), 0);
            }
          };
        }
      }
    },
    showToast() {},
    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o && o.detail; } },
    setTimeout,
    clearTimeout,
    console
  };
  vm.createContext(ctx);
  vm.runInContext(lazySection, ctx);

  // Warm first priority group: modal_warehouse is valid in IDB (should NOT hit network!), modal_settings is stale in IDB (MUST refresh!)
  await win.warmLazyModules([['modal_lounge', 'modal_warehouse', 'modal_sales', 'modal_settings']]);
  assert.equal(batchCalls.length, 1);
  assert.deepEqual(Array.from(batchCalls[0]), ['modal_lounge', 'modal_sales', 'modal_settings']);
  assert.equal(singleCalls.length, 0);
  assert.equal(idbEntries.get('modal_settings').sig, 'sig123');
  assert.match(sessionStorage.getItem('quickapp_modal_html_v1_modal_warehouse'), /IDB-WH/);
  assert.match(sessionStorage.getItem('quickapp_modal_html_v1_modal_settings'), /NEW-SETTINGS/);

  // Opening warmed modal_sales injects from memory/session cache with 0 server calls and 0 vi translation walks
  let salesReady = false;
  await win.ensureModalLoaded('modal_sales', () => { salesReady = true; });
  assert.equal(salesReady, true);
  assert.equal(singleCalls.length, 0);
  assert.equal(translateCalls, 0, 'Should skip DOM i18n walk when active language is vi');

  // Switching language to en triggers i18n walk for newly injected modals
  ctx.i18n.currentLang = 'en';
  await win.ensureModalLoaded('modal_settings');
  assert.equal(translateCalls, 1, 'Should apply translations when active language is en');
});

test('accounting and fullscreen license UI avoid background modal preload and duplicate setup', () => {
  const coreSource = fs.readFileSync(path.join(__dirname, '..', 'js_core.html'), 'utf8');
  const accountingSource = fs.readFileSync(path.join(__dirname, '..', 'js_module_accounting.html'), 'utf8');
  const activationSource = fs.readFileSync(path.join(__dirname, '..', 'js_module_activation.html'), 'utf8');
  const aiCss = fs.readFileSync(path.join(__dirname, '..', 'css_ai_assistant.html'), 'utf8');

  assert.doesNotMatch(coreSource, /\['modal_purchase',\s*'modal_reports',\s*'modal_accounting'\]/);
  assert.match(accountingSource, /if\s*\(!window\._accountingSheetsInitPending\)/);
  assert.match(accountingSource, /window\._accountingSheetsInitialized\s*=\s*true/);
  assert.match(accountingSource, /accountingModalIds\.forEach/);
  assert.match(activationSource, /if\s*\(document\.body\)\s*document\.body\.classList\.add\('in-fullscreen-erp-modal'\)/);
  assert.match(aiCss, /body\.in-fullscreen-erp-modal\s+#agAiLauncher/);
  assert.match(aiCss, /body\.in-fullscreen-erp-modal\s+#agAiPanel/);
});

