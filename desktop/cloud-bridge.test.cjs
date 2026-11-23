const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  isCloudConfigReady,
  normalizeCloudConfig,
  readCloudConfigSync,
  validateCloudApiUrl,
  writeCloudConfigAtomically
} = require('./cloud-config.cjs');
const { createRunProxy } = require('./cloud-bridge.js');
const { buildDesktop, LAZY_PARTIAL_FILES } = require('../scripts/build_desktop.cjs');

test('cloud-config validates API URLs and persists tenant config atomically', async () => {
  assert.equal(validateCloudApiUrl('https://erp.example.com/'), 'https://erp.example.com');
  assert.equal(validateCloudApiUrl('http://127.0.0.1:8080/'), 'http://127.0.0.1:8080');
  assert.throws(() => validateCloudApiUrl('ftp://erp.example.com'), /https:\/\/ hoặc http:\/\//);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xpods-cfg-'));
  const cfgPath = path.join(tmpDir, 'cloud-config.json');
  try {
    const empty = normalizeCloudConfig({});
    assert.equal(isCloudConfigReady(empty), false);
    assert.match(empty.clientId, /^CLT-[a-f0-9]{32}$/);

    const saved = await writeCloudConfigAtomically(cfgPath, {
      apiBaseUrl: 'https://cloud.xpods.test/',
      tenantId: '0123456789abcdef0123456789abcdef',
      tenantCode: 'xpm-ab12cd',
      tenantEmail: 'Boss@Example.com',
      companyName: 'Test Co',
      clientId: empty.clientId
    });
    assert.equal(isCloudConfigReady(saved), true);
    assert.equal(saved.tenantCode, 'XPM-AB12CD');
    assert.equal(saved.tenantEmail, 'boss@example.com');

    const reloaded = readCloudConfigSync(cfgPath);
    assert.deepEqual(reloaded, saved);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('cloud-bridge createRunProxy forwards chained GAS calls and avoids thenable traps', async () => {
  const calls = [];
  globalThis.window = {
    quickappDeviceWebId: 'WEB-1111222233334444',
    __xpodsRpcBridge: {
      async invoke(method, args, meta) {
        calls.push({ method, args, meta });
        if (method === 'failMe') throw new Error('Simulated failure');
        return { ok: true, echo: args };
      }
    }
  };

  try {
    const run = createRunProxy();
    assert.equal(typeof run.getSystemConfig, 'function');
    assert.equal(run.then, undefined);

    const successResult = await new Promise((resolve, reject) => {
      run
        .withUserObject({ tag: 'u1' })
        .withSuccessHandler((res, userObj) => resolve({ res, userObj }))
        .withFailureHandler(reject)
        .getSystemConfig('arg1', 42);
    });
    assert.deepEqual(successResult, { res: { ok: true, echo: ['arg1', 42] }, userObj: { tag: 'u1' } });
    assert.equal(calls[0].method, 'getSystemConfig');
    assert.equal(calls[0].meta.webId, 'WEB-1111222233334444');

    const failureErr = await new Promise(resolve => {
      run.withFailureHandler(resolve).failMe();
    });
    assert.match(failureErr.message, /Simulated failure/);
  } finally {
    delete globalThis.window;
  }
});

test('buildDesktop emits index.html with cloud-bridge.js and all lazy partials', async () => {
  const res = await buildDesktop();
  const indexPath = path.join(res.outDir, 'index.html');
  assert.ok(fs.existsSync(indexPath));
  assert.ok(fs.existsSync(path.join(res.outDir, 'cloud-bridge.js')));

  const html = fs.readFileSync(indexPath, 'utf8');
  assert.ok(html.includes('<script src="cloud-bridge.js"></script>'));
  const headMatch = html.match(/<head>[\s\S]*?<\/head>/i);
  assert.ok(headMatch);
  assert.equal(/<base\s+target=["']_top["']/i.test(headMatch[0]), false);
  assert.equal(/<\?!=/.test(html), false);

  for (const partial of LAZY_PARTIAL_FILES) {
    assert.ok(fs.existsSync(path.join(res.partialsDir, partial)), `Missing partial ${partial}`);
  }
});
