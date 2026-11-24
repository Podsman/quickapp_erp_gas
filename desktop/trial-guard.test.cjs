const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const {
  CLOCK_ROLLBACK_TOLERANCE_MS,
  TRIAL_DURATION_MS,
  TRIAL_OFFLINE_GRACE_MS,
  createTrialGuard,
  formatHardwareWebId
} = require('./trial-guard.cjs');

const FINGERPRINT = 'a'.repeat(64);
const HWID = `WEB-${FINGERPRINT}`;

function createMemoryRegistryStore(initialValue = '') {
  let raw = initialValue;
  return {
    async readRaw() {
      return raw;
    },
    async writeRaw(val) {
      raw = String(val || '');
    },
    getRaw() {
      return raw;
    }
  };
}

function createFakeCryptoBackend() {
  return {
    isAvailable: () => true,
    encrypt: text => Buffer.from(`enc:${text}`, 'utf8').toString('base64'),
    decrypt: b64 => {
      const decoded = Buffer.from(String(b64), 'base64').toString('utf8');
      if (!decoded.startsWith('enc:')) throw new Error('Invalid ciphertext');
      return decoded.slice(4);
    }
  };
}

test('formatHardwareWebId validates 64-hex fingerprint and rejects blank/zero IDs', () => {
  assert.equal(formatHardwareWebId(FINGERPRINT.toUpperCase()), HWID);
  assert.throws(() => formatHardwareWebId(''), /không hợp lệ/);
  assert.throws(() => formatHardwareWebId('0'.repeat(64)), /không hợp lệ/);
  assert.throws(() => formatHardwareWebId('WEB-MAIN'), /không hợp lệ/);
});

test('reinstall with a brand-new database keeps the original 1-time trial expiry and cannot reset 30 days', async () => {
  let currentNow = Date.UTC(2026, 10, 1, 0, 0, 0);
  const registryStore = createMemoryRegistryStore();
  const cryptoBackend = createFakeCryptoBackend();
  const originalExpiry = new Date(currentNow + TRIAL_DURATION_MS).toISOString();

  // Lần cài 1: máy chủ xPods.vn cấp 30 ngày cho HWID
  const guard1 = createTrialGuard({
    registryStore,
    cryptoBackend,
    nowFn: () => currentNow,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      headers: { get: () => new Date(currentNow).toUTCString() },
      json: async () => ({
        success: true,
        activated: true,
        isTrial: true,
        trialExhausted: false,
        status: 'TRIAL',
        trialKey: 'XPM-TRIAL-FIRST123',
        firstActivatedAt: new Date(currentNow).toISOString(),
        expiry: originalExpiry,
        daysRemaining: 30,
        serverUnixMs: currentNow
      })
    })
  });

  const first = await guard1.reconcileActivationStatus({
    fingerprint: FINGERPRINT,
    dbStatus: { success: true, activated: true, isTrial: true, expiry: originalExpiry },
    isFreshInstall: true
  });
  assert.equal(first.activated, true);
  assert.equal(first.daysRemaining, 30);
  assert.equal(first.expiry, originalExpiry);

  // 25 ngày sau, khách xóa app + tạo CSDL Supabase mới (CSDL mới tự cấp 30 ngày mới),
  // trường hợp A: có mạng -> xpods.vn vẫn trả đúng mốc hết hạn gốc (còn 5 ngày)
  currentNow += 25 * 86400000;
  const freshDbNewExpiry = new Date(currentNow + TRIAL_DURATION_MS).toISOString();
  const guard2Online = createTrialGuard({
    registryStore,
    cryptoBackend,
    nowFn: () => currentNow,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      headers: { get: () => new Date(currentNow).toUTCString() },
      json: async () => ({
        success: true,
        activated: true,
        isTrial: true,
        trialExhausted: false,
        status: 'TRIAL',
        trialKey: 'XPM-TRIAL-FIRST123',
        firstActivatedAt: new Date(currentNow - 25 * 86400000).toISOString(),
        expiry: originalExpiry,
        daysRemaining: 5,
        serverUnixMs: currentNow
      })
    })
  });

  const secondOnline = await guard2Online.reconcileActivationStatus({
    fingerprint: FINGERPRINT,
    dbStatus: { success: true, activated: true, isTrial: true, expiry: freshDbNewExpiry },
    dbServerNowMs: currentNow,
    isFreshInstall: true
  });
  assert.equal(secondOnline.activated, true);
  assert.equal(secondOnline.expiry, originalExpiry);
  assert.equal(secondOnline.daysRemaining, 5);

  // Trường hợp B: ngày 26 mất mạng (trong hạn 72h grace) & CSDL mới vẫn báo còn 30 ngày -> sổ Registry khóa đúng còn 4 ngày
  currentNow += 1 * 86400000;
  const guard3Offline = createTrialGuard({
    registryStore,
    cryptoBackend,
    nowFn: () => currentNow,
    fetchImpl: async () => {
      throw new Error('network offline');
    }
  });

  const thirdOffline = await guard3Offline.reconcileActivationStatus({
    fingerprint: FINGERPRINT,
    dbStatus: { success: true, activated: true, isTrial: true, expiry: new Date(currentNow + TRIAL_DURATION_MS).toISOString() },
    dbServerNowMs: currentNow,
    isFreshInstall: true
  });
  assert.equal(thirdOffline.activated, true);
  assert.equal(thirdOffline.expiry, originalExpiry);
  assert.equal(thirdOffline.daysRemaining, 4);
});

test('expired 30-day trial stays blocked even after reinstalling and creating a brand-new database', async () => {
  let currentNow = Date.UTC(2026, 10, 1, 0, 0, 0);
  const registryStore = createMemoryRegistryStore();
  const cryptoBackend = createFakeCryptoBackend();
  const originalExpiry = new Date(currentNow + TRIAL_DURATION_MS).toISOString();

  const guardInitial = createTrialGuard({
    registryStore,
    cryptoBackend,
    nowFn: () => currentNow,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      headers: { get: () => new Date(currentNow).toUTCString() },
      json: async () => ({
        success: true,
        activated: true,
        isTrial: true,
        trialExhausted: false,
        trialKey: 'XPM-TRIAL-ONCE',
        firstActivatedAt: new Date(currentNow).toISOString(),
        expiry: originalExpiry,
        daysRemaining: 30,
        serverUnixMs: currentNow
      })
    })
  });
  await guardInitial.reconcileActivationStatus({ fingerprint: FINGERPRINT });

  // Ngày thứ 35: cài lại app + tạo DB mới + lùi đồng hồ Windows về ngày 1
  const realServerNow = currentNow + 35 * 86400000;
  const tamperedLocalClock = currentNow;
  const guardReinstall = createTrialGuard({
    registryStore,
    cryptoBackend,
    nowFn: () => tamperedLocalClock,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      headers: { get: () => new Date(realServerNow).toUTCString() },
      json: async () => ({
        success: true,
        activated: false,
        isTrial: true,
        trialExhausted: true,
        status: 'EXPIRED',
        trialKey: 'XPM-TRIAL-ONCE',
        firstActivatedAt: new Date(currentNow).toISOString(),
        expiry: originalExpiry,
        daysRemaining: 0,
        serverUnixMs: realServerNow,
        clockTampered: true
      })
    })
  });

  const res = await guardReinstall.reconcileActivationStatus({
    fingerprint: FINGERPRINT,
    dbStatus: {
      success: true,
      activated: true,
      isTrial: true,
      expiry: new Date(tamperedLocalClock + TRIAL_DURATION_MS).toISOString()
    },
    isFreshInstall: true
  });
  assert.equal(res.activated, false);
  assert.equal(res.trialExhausted, true);
  assert.equal(res.daysRemaining, 0);
  assert.equal(res.clockTampered, true);
});

test('clock rollback while offline blocks activation with CLOCK_TAMPERED', async () => {
  let currentNow = Date.UTC(2026, 10, 15, 12, 0, 0);
  const registryStore = createMemoryRegistryStore();
  const cryptoBackend = createFakeCryptoBackend();

  const guard1 = createTrialGuard({
    registryStore,
    cryptoBackend,
    nowFn: () => currentNow,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      headers: { get: () => new Date(currentNow).toUTCString() },
      json: async () => ({
        success: true,
        activated: true,
        isTrial: true,
        trialKey: 'XPM-TRIAL-CLK',
        firstActivatedAt: new Date(currentNow - 10 * 86400000).toISOString(),
        expiry: new Date(currentNow + 20 * 86400000).toISOString(),
        daysRemaining: 20,
        serverUnixMs: currentNow
      })
    })
  });
  await guard1.reconcileActivationStatus({ fingerprint: FINGERPRINT });

  // Người dùng ngắt mạng và lùi đồng hồ 2 ngày
  const rolledBackNow = currentNow - 2 * 86400000;
  const guardTampered = createTrialGuard({
    registryStore,
    cryptoBackend,
    nowFn: () => rolledBackNow,
    fetchImpl: async () => {
      throw new Error('offline');
    }
  });
  const blocked = await guardTampered.reconcileActivationStatus({
    fingerprint: FINGERPRINT,
    dbStatus: { success: true, activated: true, isTrial: true, expiry: new Date(currentNow + 20 * 86400000).toISOString() }
  });
  assert.equal(blocked.success, false);
  assert.equal(blocked.code, 'CLOCK_TAMPERED');
});

test('trial offline grace rejects execution after 72 hours without online server verification', async () => {
  let currentNow = Date.UTC(2026, 10, 1, 0, 0, 0);
  const registryStore = createMemoryRegistryStore();
  const cryptoBackend = createFakeCryptoBackend();
  const originalExpiry = new Date(currentNow + TRIAL_DURATION_MS).toISOString();

  const guardOnline = createTrialGuard({
    registryStore,
    cryptoBackend,
    nowFn: () => currentNow,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      headers: { get: () => new Date(currentNow).toUTCString() },
      json: async () => ({
        success: true,
        activated: true,
        isTrial: true,
        trialKey: 'XPM-TRIAL-GRACE',
        firstActivatedAt: new Date(currentNow).toISOString(),
        expiry: originalExpiry,
        daysRemaining: 30,
        serverUnixMs: currentNow
      })
    })
  });
  await guardOnline.reconcileActivationStatus({ fingerprint: FINGERPRINT });

  // Quá 73 giờ không có mạng
  currentNow += TRIAL_OFFLINE_GRACE_MS + 3600000;
  const guardOffline = createTrialGuard({
    registryStore,
    cryptoBackend,
    nowFn: () => currentNow,
    fetchImpl: async () => {
      throw new Error('offline');
    }
  });
  const res = await guardOffline.reconcileActivationStatus({
    fingerprint: FINGERPRINT,
    dbStatus: { success: true, activated: true, isTrial: true, expiry: originalExpiry }
  });
  assert.equal(res.success, false);
  assert.equal(res.code, 'OFFLINE_GRACE_EXCEEDED');
});

test('paid activation is persisted in Registry ledger across reinstalls', async () => {
  const currentNow = Date.UTC(2026, 10, 1, 0, 0, 0);
  const paidExpiry = new Date(currentNow + 365 * 86400000).toISOString();
  const registryStore = createMemoryRegistryStore();
  const cryptoBackend = createFakeCryptoBackend();

  const guard = createTrialGuard({
    registryStore,
    cryptoBackend,
    nowFn: () => currentNow,
    fetchImpl: async () => {
      throw new Error('offline');
    }
  });
  await guard.recordPaidActivation({
    fingerprint: FINGERPRINT,
    result: { success: true, isTrial: false, expiry: paidExpiry, serverCheckedAt: new Date(currentNow).toISOString() }
  });

  const restored = await guard.reconcileActivationStatus({
    fingerprint: FINGERPRINT,
    dbStatus: null,
    isFreshInstall: true
  });
  assert.equal(restored.success, true);
  assert.equal(restored.activated, true);
  assert.equal(restored.isTrial, false);
  assert.equal(restored.expiry, paidExpiry);
  assert.equal(restored.daysRemaining, 365);
});

test('NSIS installer removes local DB bindings on install/uninstall while preserving HKCU trial registry', () => {
  const nsh = fs.readFileSync(path.join(__dirname, 'installer.nsh'), 'utf8');
  assert.match(nsh, /!macro customInstall/);
  assert.match(nsh, /!macro customUnInstall/);
  assert.match(nsh, /cloud-config\.json/);
  assert.match(nsh, /supabase-secret\.enc/);
  assert.match(nsh, /tenant-profile\.json/);
  assert.match(nsh, /activation-cache\.enc/);
  assert.doesNotMatch(nsh, /DeleteRegKey.*xPods ERP Dynamic/i);
});
