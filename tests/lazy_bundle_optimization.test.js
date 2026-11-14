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

  // Verify GZ1 encoded lazy partial round-trips properly
  const enGz = fs.readFileSync(path.join(distDir, 'i18n_en.html'), 'utf8');
  assert.match(enGz, /^<!--GZ1:[A-Za-z0-9+/=]+-->$/);
  const decodedEn = zlib.gunzipSync(Buffer.from(enGz.slice(8, -3), 'base64')).toString('utf8');
  assert.match(decodedEn, /^<script type="application\/json" id="i18n-data-en">/);

  // Verify simulated doGet() HTML size with lazyInclude -> '' is much smaller than root raw
  const distIndex = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
  const doGetHtml = distIndex
    .replace(/<\?!=\s*include\(['"]([^'"]+)['"]\);\s*\?>/g, (_, name) => fs.readFileSync(path.join(distDir, `${name}.html`), 'utf8'))
    .replace(/<\?!=\s*lazyInclude\(['"][^'"]+['"]\);\s*\?>/g, '');
  assert.ok(
    Buffer.byteLength(doGetHtml, 'utf8') < 4.5 * 1024 * 1024,
    `Expected simulated initial doGet HTML < 4.5 MB, got ${(Buffer.byteLength(doGetHtml, 'utf8') / 1024 / 1024).toFixed(2)} MB`
  );
  assert.doesNotMatch(doGetHtml, /id="i18n-data-en"/);
  assert.doesNotMatch(doGetHtml, /id="i18n-data-fr"/);
  assert.doesNotMatch(doGetHtml, /id="loungeWorkspaceLayer"/);
  assert.match(doGetHtml, /id="i18n-data-vi"/);
  assert.match(doGetHtml, /id="lazy-modal-host"/);
});

test('code.gs lazy server endpoints validate whitelists and decode GZ1 payloads', () => {
  const codeGs = fs.readFileSync(path.join(root, 'code.gs'), 'utf8');
  const start = codeGs.indexOf('function include(filename)');
  const end = codeGs.indexOf('function extractSpreadsheetId', start);
  assert.ok(start >= 0 && end > start);

  const gzModal = '<!--GZ1:' + zlib.gzipSync(Buffer.from('<div id="salesCustomersModal">Sales</div>', 'utf8')).toString('base64') + '-->';
  const gzEn = '<!--GZ1:' + zlib.gzipSync(Buffer.from('<script type="application/json" id="i18n-data-en">{"hello":"Hello"}</script>', 'utf8')).toString('base64') + '-->';
  const fileMap = {
    modal_sales: gzModal,
    i18n_en: gzEn,
    user_manual: '<!--GZ1:' + zlib.gzipSync(Buffer.from('<html>Manual</html>', 'utf8')).toString('base64') + '-->',
  };

  const context = vm.createContext({
    HtmlService: {
      createHtmlOutputFromFile(name) {
        return { getContent: () => fileMap[name] || '' };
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
  assert.equal(context.lazyInclude('modal_sales'), '');
  assert.equal(context.getModalPartial('modal_sales'), '<div id="salesCustomersModal">Sales</div>');
  assert.equal(context.getI18nDictionary('en'), '{"hello":"Hello"}');
  assert.equal(context.getUserManualHtml(), '<html>Manual</html>');
  assert.throws(() => context.getModalPartial('../secret'), /Unsupported modal partial/);
  assert.throws(() => context.getI18nDictionary('de'), /Unsupported language/);
});

test('i18n engine loads vi synchronously and lazy-loads en via GAS + sessionStorage on setLanguage', async () => {
  const i18nScript = extractScriptFromHtml(path.join(root, 'js_module_i18n.html'));
  const sessionStorage = makeMemoryStorage();
  const localStorage = makeMemoryStorage();
  const calls = [];
  const dispatched = [];

  const elements = new Map([
    ['i18n-data-vi', { textContent: JSON.stringify({ greeting: 'Xin chào', only_vi: 'Chỉ VI' }) }],
  ]);

  function makeContext() {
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
              this._ok(JSON.stringify({ greeting: 'Hello', only_vi: 'EN value' }));
            },
          },
        },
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
});

test('dist-gas scripts are GAS-safe (no unescaped // in literals, <script>, non-ASCII, or syntax errors)', () => {
  const acorn = require('acorn');
  const distDir = path.join(root, 'dist-gas');
  const files = fs.readdirSync(distDir).filter((f) => /^js_.*\.html$/i.test(f));
  assert.ok(files.length > 0, 'Expected minified js_*.html files in dist-gas');

  for (const file of files) {
    const html = fs.readFileSync(path.join(distDir, file), 'utf8');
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

