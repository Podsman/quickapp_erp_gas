const assert = require('node:assert/strict');
const test = require('node:test');
const zlib = require('node:zlib');
const { startCloudServer } = require('./index.cjs');
const { MemoryStorageDriver } = require('./storage/memory-driver.cjs');

test('Cloud API Server supports multi-machine onboarding, shared DB sync, tenant isolation, and backups', async () => {
  const storage = new MemoryStorageDriver();
  const srv = await startCloudServer({ port: 0, listenHost: '127.0.0.1', storage });
  const baseUrl = srv.url;

  try {
    // 1. Health check
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.ok, true);
    assert.equal(health.mode, 'cloud');
    assert.equal(health.dbConnected, true);

    // 2. Machine 1 Onboarding: Create Tenant A with zero opening Go-Live and custom branding
    const webId1 = 'WEB-1111222233334444';
    const tinyPngDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const createRes = await fetch(`${baseUrl}/api/onboarding/create-tenant`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-machine-0001' },
      body: JSON.stringify({
        webId: webId1,
        joinCode: 'JOIN-2026',
        openingMode: 'zero',
        company: {
          companyName: 'Cong ty TNHH Cloud Test A',
          brandShortName: 'ACME ERP',
          brandLogoDataUrl: tinyPngDataUrl,
          businessIndustry: 'apparel_fashion',
          taxCode: '0312345678',
          email: 'owner.a@example.com',
          address: '123 Nguyen Hue, Q1, HCM',
          phone: '0909123456',
          legalRep: 'Nguyen Van A',
          accStandard: 'TT200',
          vatRate: '8',
          fiscalYear: 2026
        },
        branch: {
          storeName: 'Chi nhanh Trung Tam',
          deptCode: 'HCM01',
          warehouseCode: 'WH-HCM01',
          siteCode: 'SITE-HCM01',
          priceRegion: 'HCM'
        },
        admin: {
          username: 'bossadmin',
          password: 'AdminPass2026',
          fullName: 'Giam Doc A'
        },
        integrations: {
          vatProvider: 'VNPT',
          vatUsername: 'vnpt_user',
          vatPassword: 'VatSecretValue99',
          posPin: '8899'
        }
      })
    });
    const created = await createRes.json();
    assert.equal(createRes.status, 201, created.message);
    assert.equal(created.success, true);
    assert.match(created.tenantCode, /^XPM-[A-Z0-9]{6}$/);
    assert.equal(created.tenantEmail, 'owner.a@example.com');
    assert.equal(created.brandShortName, 'ACME ERP');
    assert.equal(created.brandLogoDataUrl, tinyPngDataUrl);
    assert.equal(created.businessIndustry, 'apparel_fashion');
    assert.ok(created.companyProfile);
    assert.equal(created.companyProfile.businessIndustry, 'apparel_fashion');
    assert.equal(created.companyProfile.companyName, 'Cong ty TNHH Cloud Test A');
    assert.equal(created.companyProfile.brandShortName, 'ACME ERP');
    assert.equal(created.companyProfile.taxCode, '0312345678');
    assert.equal(created.companyProfile.address, '123 Nguyen Hue, Q1, HCM');
    assert.equal(created.companyProfile.accStandard, 'TT200');
    assert.equal(created.companyProfile.warehouseCode, 'WH-HCM01');
    assert.ok(created.activation && created.activation.activated === true);

    // 3. Machine 1 Login via tenantCode + Go-Live Preflight + Add Staff User
    const optsRes = await fetch(`${baseUrl}/api/rpc/getLoginUserOptions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-machine-0001' },
      body: JSON.stringify({ args: [created.tenantCode, webId1] })
    });
    const optsJson = await optsRes.json();
    assert.equal(optsJson.ok, true);
    assert.ok(optsJson.data.some(u => u.username === 'bossadmin'));

    const login1Res = await fetch(`${baseUrl}/api/rpc/loginUser`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-machine-0001' },
      body: JSON.stringify({ args: ['bossadmin', 'AdminPass2026', webId1, created.tenantCode] })
    });
    const login1 = (await login1Res.json()).data;
    assert.equal(login1.success, true, login1.message);
    assert.equal(Boolean(login1.mustChangePassword), false);
    const token1 = login1.purchaseSession;
    assert.ok(token1);

    // Check Go-Live preflight is immediately GO_LIVE_READY
    const preflightRes = await fetch(`${baseUrl}/api/rpc/systemRunGoLivePreflight`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Client-Id': 'CLT-machine-0001',
        'X-Session-Token': token1
      },
      body: JSON.stringify({ args: [2026, token1] })
    });
    const preflight = (await preflightRes.json()).data;
    assert.equal(preflight.success, true, preflight.message);
    assert.equal(preflight.code, 'GO_LIVE_READY', JSON.stringify(preflight.data));

    // Admin on Machine 1 adds staff account for Machine 2
    const addStaffRes = await fetch(`${baseUrl}/api/rpc/addNewUser`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Client-Id': 'CLT-machine-0001',
        'X-Session-Token': token1
      },
      body: JSON.stringify({ args: ['bossadmin', 'cashier1', 'CashierPass2026', 'staff', token1, 'HCM01'] })
    });
    const addStaff = (await addStaffRes.json()).data;
    assert.equal(addStaff.success, true, addStaff.message);

    // 4. Machine 2 Onboarding (Join existing tenant)
    const badJoinRes = await fetch(`${baseUrl}/api/onboarding/join-tenant`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-machine-0002' },
      body: JSON.stringify({ tenantIdentifier: created.tenantCode, joinCode: 'WRONG', webId: 'WEB-aaaa1111bbbb2222' })
    });
    assert.equal(badJoinRes.status, 403);

    const webId2 = 'WEB-aaaa1111bbbb2222';
    const joinRes = await fetch(`${baseUrl}/api/onboarding/join-tenant`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-machine-0002' },
      body: JSON.stringify({ tenantIdentifier: created.tenantCode, joinCode: 'JOIN-2026', webId: webId2 })
    });
    const joined = await joinRes.json();
    assert.equal(joinRes.status, 200, joined.message);
    assert.equal(joined.tenantId, created.tenantId);
    assert.equal(joined.brandShortName, 'ACME ERP');
    assert.equal(joined.brandLogoDataUrl, tinyPngDataUrl);
    assert.equal(joined.businessIndustry, 'apparel_fashion');
    assert.ok(joined.companyProfile);
    assert.equal(joined.companyProfile.businessIndustry, 'apparel_fashion');
    assert.equal(joined.companyProfile.companyName, 'Cong ty TNHH Cloud Test A');
    assert.equal(joined.companyProfile.taxCode, '0312345678');
    assert.equal(joined.companyProfile.address, '123 Nguyen Hue, Q1, HCM');
    assert.equal(joined.companyProfile.accStandard, 'TT200');
    assert.equal(joined.companyProfile.warehouseCode, 'WH-HCM01');
    assert.ok(joined.activation && joined.activation.activated === true);

    // 5. Machine 2 Logs in as cashier1 & reads shared company config
    const login2Res = await fetch(`${baseUrl}/api/rpc/loginUser`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-machine-0002' },
      body: JSON.stringify({ args: ['cashier1', 'CashierPass2026', webId2, joined.tenantEmail] })
    });
    const login2 = (await login2Res.json()).data;
    assert.equal(login2.success, true, login2.message);
    const token2 = login2.purchaseSession;

    // Must change password on new staff if flagged, or read config if allowed; handle if mustChangePassword
    if (login2.mustChangePassword) {
      await fetch(`${baseUrl}/api/rpc/changePassword`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Client-Id': 'CLT-machine-0002',
          'X-Session-Token': token2
        },
        body: JSON.stringify({ args: ['cashier1', 'CashierPass2026', 'CashierNew2026', token2] })
      });
    }

    const cfg2Res = await fetch(`${baseUrl}/api/rpc/getSystemConfig`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Client-Id': 'CLT-machine-0002',
        'X-Session-Token': token2
      },
      body: JSON.stringify({ args: [] })
    });
    const cfg2 = (await cfg2Res.json()).data;
    assert.equal(cfg2.companyName, 'Cong ty TNHH Cloud Test A');
    assert.equal(cfg2.taxCode, '0312345678');
    assert.equal(cfg2.vatPasswordConfigured, true);
    assert.equal(cfg2.vatPassword, ''); // redacted!

    // 6. Multi-Tenant Isolation: Create Tenant B & verify Tenant A cannot access Tenant B
    const createBRes = await fetch(`${baseUrl}/api/onboarding/create-tenant`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-machine-0003' },
      body: JSON.stringify({
        webId: 'WEB-cccc3333dddd4444',
        openingMode: 'later',
        company: { companyName: 'Cong ty B Doc Lap', email: 'owner.b@example.com' },
        branch: { storeName: 'Kho B', deptCode: 'HN01', warehouseCode: 'WH-HN01', priceRegion: 'HN' },
        admin: { username: 'adminb', password: 'PasswordB123' }
      })
    });
    const tenantB = await createBRes.json();
    assert.equal(createBRes.status, 201, tenantB.message);
    assert.equal(tenantB.brandShortName, '');
    assert.equal(tenantB.brandLogoDataUrl, '');

    // Cross-tenant header tampering is rejected
    const crossRes = await fetch(`${baseUrl}/api/rpc/getSystemConfig`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Client-Id': 'CLT-machine-0001',
        'X-Session-Token': token1,
        'X-Tenant-Id': tenantB.tenantId
      },
      body: JSON.stringify({ args: [] })
    });
    assert.equal(crossRes.status, 403);

    // Login Tenant B & verify clean isolation
    const loginBRes = await fetch(`${baseUrl}/api/rpc/loginUser`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-machine-0003' },
      body: JSON.stringify({ args: ['adminb', 'PasswordB123', 'WEB-cccc3333dddd4444', tenantB.tenantCode] })
    });
    const tokenB = (await loginBRes.json()).data.purchaseSession;
    const cfgBRes = await fetch(`${baseUrl}/api/rpc/getSystemConfig`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Client-Id': 'CLT-machine-0003',
        'X-Session-Token': tokenB
      },
      body: JSON.stringify({ args: [] })
    });
    const cfgB = (await cfgBRes.json()).data;
    assert.equal(cfgB.companyName, 'Cong ty B Doc Lap');
    assert.equal(cfgB.vatPasswordConfigured, false);

    // 7. Backup download & authorization check
    const backupsRes = await fetch(`${baseUrl}/api/rpc/systemGetBackups`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Client-Id': 'CLT-machine-0001',
        'X-Session-Token': token1
      },
      body: JSON.stringify({ args: [token1] })
    });
    const backupsList = (await backupsRes.json()).data;
    assert.equal(backupsList.success, true);
    assert.ok(backupsList.data.length >= 1);
    const backupUrl = backupsList.data[0].fileUrl;

    const unauthDownload = await fetch(`${baseUrl}${backupUrl}`);
    assert.equal(unauthDownload.status, 401);

    const wrongTenantDownload = await fetch(`${baseUrl}${backupUrl}`, {
      headers: { Authorization: `Bearer ${tokenB}` }
    });
    assert.equal(wrongTenantDownload.status, 403);

    const validDownload = await fetch(`${baseUrl}${backupUrl}`, {
      headers: { Authorization: `Bearer ${token1}` }
    });
    assert.equal(validDownload.status, 200);
    const gzBytes = Buffer.from(await validDownload.arrayBuffer());
    const parsedSnapshot = JSON.parse(zlib.gunzipSync(gzBytes).toString('utf8'));
    assert.equal(parsedSnapshot.tenantId, created.tenantId);
  } finally {
    await srv.stop();
  }
});

test('Cloud API Server enforces localAuthToken when enabled for embedded desktop mode', async () => {
  const storage = new MemoryStorageDriver();
  const srv = await startCloudServer({
    port: 0,
    listenHost: '127.0.0.1',
    storage,
    localAuthToken: 'test-bridge-secret-123',
    poolSize: 1
  });
  try {
    const missing = await fetch(`${srv.url}/api/health`);
    assert.equal(missing.status, 401);

    const wrong = await fetch(`${srv.url}/api/health`, {
      headers: { 'X-Local-Bridge-Secret': 'wrong-secret' }
    });
    assert.equal(wrong.status, 401);

    const ok = await fetch(`${srv.url}/api/health`, {
      headers: { 'X-Local-Bridge-Secret': 'test-bridge-secret-123' }
    });
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).ok, true);
  } finally {
    await srv.stop();
  }
});
