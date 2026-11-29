const assert = require('node:assert/strict');
const test = require('node:test');
const zlib = require('node:zlib');
const { GasHostPool, isAllowedExternalUrl } = require('./gas-host.cjs');
const { MemoryStorageDriver } = require('../storage/memory-driver.cjs');

test('Currency providers are allowlisted only over HTTPS', () => {
  assert.equal(isAllowedExternalUrl('https://api.frankfurter.dev/v2/currencies'), true);
  assert.equal(isAllowedExternalUrl('https://portal.vietcombank.com.vn/Usercontrols/TVPortal.TyGia/pXML.aspx'), true);
  assert.equal(isAllowedExternalUrl('http://api.frankfurter.dev/v2/currencies'), false);
});

test('GasHostPool loads all 17 GS files and executes core GAS adapters cleanly', async () => {
  const storage = new MemoryStorageDriver();
  await storage.init();
  const host = new GasHostPool({ storage, poolSize: 1 });
  await host.start();

  try {
    assert.ok(host.isPublicMethod('loginUser'));
    assert.ok(host.isPublicMethod('setupErpMasterSheets'));
    assert.ok(host.isPublicMethod('systemCreateBackup'));
    assert.ok(host.isPublicMethod('exportFestiveContract'));
    assert.equal(host.isPublicMethod('doGet'), false);
    assert.equal(host.isPublicMethod('doPost'), false);

    // Verify lazy HTML dictionary RPC runs cleanly inside VM too
    const viJson = await host.invoke('getI18nDictionary', ['vi'], { clientId: 'test-client' });
    const parsedVi = JSON.parse(viJson);
    assert.ok(parsedVi && typeof parsedVi === 'object');

    // Verify tenant mode status returns true in Cloud runtime
    const tenantMode = await host.invoke('getQuickappTenantModeStatus', [], { clientId: 'test-client' });
    assert.equal(tenantMode, true);

    // Verify Date values round-trip through storage JSONB as real Date objects
    const now = new Date('2026-11-23T03:00:00.000Z');
    await storage.saveSheetsBatch('__GLOBAL__', [{
      op: 'upsert',
      sheetName: 'DateTest',
      order: 0,
      rows: [['ColA', 'ColB'], ['Row1', now]]
    }]);
    const sheet = await storage.getSheet('__GLOBAL__', 'DateTest');
    assert.ok(sheet.rows[1][1] instanceof Date);
    assert.equal(sheet.rows[1][1].toISOString(), now.toISOString());

    // Verify encrypted secret properties round-trip and stay encrypted at rest
    await storage.setProperty('tenant-a', 'SYSCFG_SECRET_vatPassword', 'SuperSecret123');
    const rawProp = storage.properties.get('tenant-a\u0000SYSCFG_SECRET_vatPassword');
    assert.equal(rawProp.isEncrypted, true);
    assert.notEqual(rawProp.value, 'SuperSecret123');
    assert.equal(await storage.getProperty('tenant-a', 'SYSCFG_SECRET_vatPassword'), 'SuperSecret123');
    assert.equal(await storage.getProperty('tenant-b', 'SYSCFG_SECRET_vatPassword'), null);

    // Verify backup snapshot produces valid gzipped JSON
    const bkp = await storage.createBackupSnapshot({
      tenantId: '__GLOBAL__',
      backupId: 'BKP-TEST-1',
      backupName: 'Test-Snapshot',
      createdBy: 'tester'
    });
    assert.equal(bkp.sheetsCount, 1);
    assert.equal(bkp.totalRows, 2);
    const storedBkp = await storage.getBackup('BKP-TEST-1');
    const decoded = JSON.parse(zlib.gunzipSync(storedBkp.snapshotGz).toString('utf8'));
    assert.equal(decoded.sheets[0].name, 'DateTest');
  } finally {
    await host.shutdown();
    await storage.close();
  }
});

test('Distributed locks serialize concurrent lock acquisitions in MemoryStorageDriver', async () => {
  const storage = new MemoryStorageDriver();
  const order = [];
  const lock1 = await storage.acquireLock('tenant:t1', 2000);
  order.push('acquired-1');

  const waiter = storage.acquireLock('tenant:t1', 2000).then(async lock2 => {
    order.push('acquired-2');
    await storage.releaseLock(lock2);
    order.push('released-2');
  });

  await new Promise(r => setTimeout(r, 40));
  order.push('releasing-1');
  await storage.releaseLock(lock1);
  await waiter;

  assert.deepEqual(order, ['acquired-1', 'releasing-1', 'acquired-2', 'released-2']);
  await storage.close();
});
