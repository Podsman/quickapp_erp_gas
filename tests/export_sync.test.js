const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const read = name => fs.readFileSync(require('node:path').join(__dirname, '..', name), 'utf8');
const webId = 'WEB-0123456789abcdef';
const other = 'WEB-abcdef0123456789';
const token = '1'.repeat(64);

function backend() {
    const db = new Map();
    const props = { getProperty: k => db.get(k) ?? null, setProperty: (k, v) => db.set(k, v) };
    const actor = { tenantId: 'shop', isGlobal: true };
    const ctx = {
        PropertiesService: { getScriptProperties: () => props },
        LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
        CacheService: { getScriptCache: () => ({ get: () => JSON.stringify({ deviceId: webId, tenantId: 'shop' }) }) },
        purchaseSessionCacheKey_: t => t,
        quickappTenantModeEnabled_: () => true,
        userAccessRequireAdmin_: t => { assert.equal(t, token, 'admin required'); return actor; },
        Logger: console
    };
    vm.runInNewContext(read('activation_backend.gs'), ctx);
    const rows = [webId, webId, other].map(id => [id, '', '', '', '2099-01-01T00:00:00Z', '', 'ACTIVE']);
    ctx.quickappActivationEnsureSheet_ = () => ({
        getLastRow: () => rows.length + 1, getRange: () => ({ getValues: () => rows })
    });
    ctx.quickappActivationHasActiveBinding_ = id => id === webId;
    db.set(ctx.quickappTenantDeviceStoreKey_('shop', webId), 'inherit');
    return { ctx, actor, db };
}

test('only authorized admins can target eligible distinct devices in their tenant', () => {
    const { ctx, actor } = backend();
    assert.throws(() => ctx.configureExportSync('bad', 'sync', null), /admin required/);
    assert.throws(() => ctx.configureExportSync(token, 'sync', [other]), /phạm vi/);
    assert.throws(() => ctx.configureExportSync(token, 'sync', ''), /Lệnh không hợp lệ/);
    assert.equal(ctx.configureExportSync(token, 'sync', 'ALL').count, 1);
    assert.equal(ctx.getExportSyncState(other, token).loginRequired, true);
    assert.equal(ctx.getExportSyncState(webId, '').loginRequired, true);
    ctx.configureExportSync(token, 'always', true);
    assert.equal(ctx.getExportSyncState(webId, token).always, true);
    actor.isGlobal = false;
    actor.allowedStores = ['OTHER'];
    assert.throws(() => ctx.configureExportSync(token, 'always', false), /ALL/);
    assert.throws(() => ctx.configureExportSync(token, 'sync', null), /phạm vi/);
});

test('old acknowledgments cannot complete a new command', () => {
    const { ctx } = backend();
    ctx.configureExportSync(token, 'sync', [webId]);
    const first = ctx.getExportSyncState(webId, token);
    ctx.configureExportSync(token, 'sync', null);
    const last = ctx.getExportSyncState(webId, token, first);
    assert.notEqual(last.request, first.request);
    assert.equal(last.completed, '');
    ctx.getExportSyncState(webId, token, last);
    assert.equal(ctx.listQuickappActivations(token).records.find(r => r.webId === webId).exportSync.completed, last.request);
    assert.throws(() => ctx.downloadRequiredExport(webId, token, 'another'), /doanh nghiệp/);
});

test('mandatory read refuses substitutes and empty Export, uses actual Export mapping', () => {
    const ss = { getSheetByName: name => name === 'Export' ? sheet : null };
    let sheet = null;
    const ctx = { Logger: { log() {} }, console: { error() {} }, quickappTenantModeEnabled_: () => false };
    vm.runInNewContext(read('code.gs'), ctx);
    ctx.getMasterSpreadsheet = () => ss;
    ctx.getMasterDataSheet_ = () => assert.fail('must not auto-select another sheet');
    assert.throws(() => ctx.getAllDataForCacheInternal_(true), /Export/);
    sheet = { getLastRow: () => 1 };
    assert.throws(() => ctx.getAllDataForCacheInternal_(true), /Export/);
    sheet = { getLastRow: () => 2, getLastColumn: () => 2,
        getRange: () => ({ getValues: () => [['Product Name English', 'Product ID'], ['Tea', 'T1']] }) };
    assert.equal(ctx.getAllDataForCacheInternal_(true)[0].i, 'T1');
});

test('failed durable writes keep old data, success replaces only product keys', async () => {
    const src = read('js_core.html');
    const data = new Map(Object.entries({ quickapp_web_id: webId, quickapp_activation_cache: 'key',
        orders: 'draft', localProductCache: 'old', rpos_product_cache: 'old' }));
    const ctx = { window: {}, localStorage: {
        getItem: k => data.get(k), setItem: (k,v) => data.set(k,v), removeItem: k => data.delete(k)
    }, normalizeProductCacheRecords: a => a, applyLoadedProductCache: a => a,
    updateLoginCacheStatusDisplay() {}, updatePosEmptyState() {},
    writeProductCacheToIndexedDB: async () => { throw Error('disk full'); } };
    vm.runInNewContext(src.slice(src.indexOf('let catalogGeneration'), src.indexOf('function loadLoginProductCache')), ctx);
    const commit = ctx.window.commitRequiredExport;
    await assert.rejects(commit([], () => true), /Export/);
    await assert.rejects(commit([{ i: 'tea' }], () => true), /disk full/);
    assert.equal(data.get('localProductCache'), 'old');
    ctx.writeProductCacheToIndexedDB = async () => {};
    await commit([{ i: 'tea' }], () => true);
    assert.equal(data.has('rpos_product_cache'), false);
    assert.equal(data.get('quickapp_web_id'), webId);
    assert.equal(data.get('quickapp_activation_cache'), 'key');
    assert.equal(data.get('orders'), 'draft');
    assert.equal(ctx.window.cachedProducts[0].i, 'tea');
});

test('AI visibility is tenant-wide, boolean, restricted to global admins and independent from Export', () => {
    const {ctx,actor,db}=backend();
    assert.equal(ctx.getExportSyncState(webId,token).aiVisible,true);
    assert.throws(()=>ctx.configureExportSync('bad','aiSet',false),/admin required/);
    assert.throws(()=>ctx.configureExportSync(token,'aiSet','false'),/không hợp lệ/);
    actor.isGlobal=false;
    assert.throws(()=>ctx.configureExportSync(token,'aiSet',false),/ALL/);
    actor.isGlobal=true;
    ctx.configureExportSync(token,'aiSet',false);
    assert.equal(ctx.configureExportSync(token,'aiRead').aiVisible,false);
    const state=ctx.getExportSyncState(webId,token);
    assert.equal(state.aiVisible,false);
    assert.equal(state.request,'');
    assert.equal(ctx.exportSyncState_(ctx.PropertiesService.getScriptProperties(),ctx.exportSyncPrefix_('different'),other).aiVisible,true);
    assert.equal(ctx.exportSyncState_(ctx.PropertiesService.getScriptProperties(),state.scope,other).aiVisible,false);
    ctx.configureExportSync(token,'aiSet',true);
    assert.equal(ctx.getExportSyncState(webId,token).aiVisible,true);
});
