const { execFile } = require('node:child_process');
const crypto = require('node:crypto');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { promisify } = require('node:util');

const execFileAsync = promisify(execFile);

const TRIAL_AUTHORITY_URL = 'https://www.xpods.vn/api/trial-status.php';
const TRIAL_DURATION_MS = 30 * 24 * 60 * 60 * 1000;
const CLOCK_ROLLBACK_TOLERANCE_MS = 5 * 60 * 1000;
const TRIAL_OFFLINE_GRACE_MS = 72 * 60 * 60 * 1000;
const REGISTRY_KEY = 'HKCU\\Software\\Annam Gourmet Distribution System';
const LEGACY_REGISTRY_KEY = 'HKCU\\Software\\xPods ERP Dynamic';
const REGISTRY_VALUE = 'DeviceTrialLedgerV1';
const LEDGER_VERSION = 1;

function formatHardwareWebId(fingerprint) {
  const clean = String(fingerprint || '').trim().toLowerCase();
  if (!/^[a-f0-9]{16,64}$/.test(clean) || /^0+$/.test(clean)) {
    throw new Error('Mã định danh phần cứng (HWID) không hợp lệ.');
  }
  return `WEB-${clean}`;
}

function parseIsoMs(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? value : 0;
  }
  const text = String(value || '').trim();
  if (!text) return 0;
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function computeLedgerMac(payload, fingerprint) {
  const canonical = JSON.stringify({
    version: payload.version,
    hwid: payload.hwid,
    trialKey: payload.trialKey || '',
    firstTrialStartedAt: payload.firstTrialStartedAt || 0,
    trialExpiresAt: payload.trialExpiresAt || 0,
    paidExpiresAt: payload.paidExpiresAt || 0,
    maxSeenUtcMs: payload.maxSeenUtcMs || 0,
    lastServerCheckMs: payload.lastServerCheckMs || 0,
    status: payload.status || 'TRIAL'
  });
  return crypto
    .createHmac('sha256', `xpods-trial-ledger:v1:${String(fingerprint || '').toLowerCase()}`)
    .update(canonical, 'utf8')
    .digest('hex');
}

function createWindowsRegistryStore() {
  return {
    async readRaw() {
      if (process.platform !== 'win32') return '';
      for (const key of [REGISTRY_KEY, LEGACY_REGISTRY_KEY]) {
        try {
          const res = await execFileAsync('reg.exe', [
            'query',
            key,
            '/v',
            REGISTRY_VALUE
          ], { timeout: 5000, windowsHide: true });
          const match = String(res.stdout || '').match(/DeviceTrialLedgerV1\s+REG_SZ\s+([^\r\n]+)/i);
          if (match && match[1]) return match[1].trim();
        } catch {
          // Try next registry key
        }
      }
      return '';
    },
    async writeRaw(value) {
      if (process.platform !== 'win32') return;
      await execFileAsync('reg.exe', [
        'add',
        REGISTRY_KEY,
        '/v',
        REGISTRY_VALUE,
        '/t',
        'REG_SZ',
        '/d',
        String(value || ''),
        '/f'
      ], { timeout: 5000, windowsHide: true });
    }
  };
}

function createDefaultCryptoBackend() {
  return {
    isAvailable() {
      try {
        const { safeStorage } = require('electron');
        return Boolean(safeStorage && safeStorage.isEncryptionAvailable());
      } catch {
        return false;
      }
    },
    encrypt(plaintext) {
      const { safeStorage } = require('electron');
      return safeStorage.encryptString(String(plaintext)).toString('base64');
    },
    decrypt(encoded) {
      const { safeStorage } = require('electron');
      return safeStorage.decryptString(Buffer.from(String(encoded), 'base64'));
    }
  };
}

function createTrialGuard(options = {}) {
  const registryStore = options.registryStore || createWindowsRegistryStore();
  const cryptoBackend = options.cryptoBackend || createDefaultCryptoBackend();
  const fetchImpl = options.fetchImpl || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
  const nowFn = options.nowFn || (() => Date.now());
  const authorityUrl = options.authorityUrl || TRIAL_AUTHORITY_URL;

  async function readLedger(fingerprint) {
    const hwid = formatHardwareWebId(fingerprint);
    try {
      const raw = await registryStore.readRaw();
      if (!raw) return null;
      let parsedJson = '';
      if (raw.startsWith('dpapi:')) {
        if (!cryptoBackend.isAvailable()) return null;
        parsedJson = cryptoBackend.decrypt(raw.slice('dpapi:'.length));
      } else if (raw.startsWith('plain:')) {
        parsedJson = Buffer.from(raw.slice('plain:'.length), 'base64').toString('utf8');
      } else {
        return null;
      }
      const parsed = JSON.parse(parsedJson);
      if (!parsed || parsed.version !== LEDGER_VERSION || parsed.hwid !== hwid) {
        return null;
      }
      const expectedMac = computeLedgerMac(parsed, fingerprint);
      if (!parsed.mac || String(parsed.mac) !== expectedMac) {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  async function writeLedger(fingerprint, nextState) {
    const hwid = formatHardwareWebId(fingerprint);
    const payload = {
      version: LEDGER_VERSION,
      hwid,
      trialKey: String(nextState.trialKey || ''),
      firstTrialStartedAt: Number(nextState.firstTrialStartedAt) || 0,
      trialExpiresAt: Number(nextState.trialExpiresAt) || 0,
      paidExpiresAt: Number(nextState.paidExpiresAt) || 0,
      maxSeenUtcMs: Number(nextState.maxSeenUtcMs) || 0,
      lastServerCheckMs: Number(nextState.lastServerCheckMs) || 0,
      status: String(nextState.status || 'TRIAL')
    };
    payload.mac = computeLedgerMac(payload, fingerprint);
    const serialized = JSON.stringify(payload);
    const encoded = cryptoBackend.isAvailable()
      ? `dpapi:${cryptoBackend.encrypt(serialized)}`
      : `plain:${Buffer.from(serialized, 'utf8').toString('base64')}`;
    await registryStore.writeRaw(encoded);
    return payload;
  }

  async function fetchCentralTrialStatus(hwid, fetchOptions = {}) {
    if (!fetchImpl) {
      return { ok: false, temporaryFailure: true, message: 'Fetch API không khả dụng.' };
    }
    const controller = new AbortController();
    const timeoutMs = Number(fetchOptions.timeoutMs) > 0 ? Number(fetchOptions.timeoutMs) : 8000;
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(authorityUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json'
        },
        body: JSON.stringify({
          hwid,
          platform: 'desktop',
          app_id: 'xpods-mini-erp',
          client_time_utc: new Date(nowFn()).toISOString(),
          is_fresh_install: Boolean(fetchOptions.isFreshInstall)
        }),
        signal: controller.signal
      });
      const dateHeader = response.headers && typeof response.headers.get === 'function'
        ? response.headers.get('date')
        : '';
      const headerServerMs = parseIsoMs(dateHeader);
      const data = await response.json().catch(() => null);
      if (!response.ok || !data || data.success !== true) {
        return {
          ok: false,
          temporaryFailure: response.status >= 500 || response.status === 0,
          serverUnixMs: (data && Number(data.serverUnixMs)) || headerServerMs || 0,
          message: (data && data.message) || `Máy chủ bản quyền trả về HTTP ${response.status}.`
        };
      }
      const serverUnixMs = Number(data.serverUnixMs) || parseIsoMs(data.serverNow) || headerServerMs || 0;
      return {
        ok: true,
        activated: Boolean(data.activated),
        isTrial: data.isTrial !== false,
        trialExhausted: Boolean(data.trialExhausted),
        status: String(data.status || (data.activated ? 'TRIAL' : 'EXPIRED')),
        trialKey: String(data.trialKey || ''),
        firstActivatedAtMs: parseIsoMs(data.firstActivatedAt),
        expiryMs: parseIsoMs(data.expiry),
        daysRemaining: Number(data.daysRemaining) || 0,
        serverUnixMs,
        clockTampered: Boolean(data.clockTampered),
        message: String(data.message || '')
      };
    } catch (error) {
      return {
        ok: false,
        temporaryFailure: true,
        message: error && error.name === 'AbortError'
          ? 'Kết nối máy chủ xác thực dùng thử xPods.vn quá thời gian chờ.'
          : String((error && error.message) || 'Không thể kết nối máy chủ bản quyền xPods.vn.')
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async function reconcileActivationStatus({ fingerprint, dbStatus, dbServerNowMs = 0, isFreshInstall = false } = {}) {
    const hwid = formatHardwareWebId(fingerprint);
    const localNow = Number(nowFn());
    const ledger = await readLedger(fingerprint);
    const central = await fetchCentralTrialStatus(hwid, {
      isFreshInstall: Boolean(isFreshInstall || !ledger)
    });

    const trustedServerNowMs = Math.max(
      Number(central.serverUnixMs) || 0,
      Number(dbServerNowMs) || 0
    );
    const prevMaxSeen = ledger ? (Number(ledger.maxSeenUtcMs) || 0) : 0;

    const localBehindServer = trustedServerNowMs > 0 && localNow < (trustedServerNowMs - CLOCK_ROLLBACK_TOLERANCE_MS);
    const localBehindWaterMark = prevMaxSeen > 0 && localNow < (prevMaxSeen - CLOCK_ROLLBACK_TOLERANCE_MS);
    const clockTampered = Boolean(localBehindServer || localBehindWaterMark || central.clockTampered);

    const effectiveNowMs = Math.max(localNow, trustedServerNowMs, prevMaxSeen);

    if (clockTampered && !central.ok && trustedServerNowMs === 0) {
      return {
        success: false,
        activated: false,
        temporaryFailure: false,
        code: 'CLOCK_TAMPERED',
        message: 'Phát hiện đồng hồ máy tính bị chỉnh lùi ngày. Vui lòng đồng bộ lại ngày giờ chính xác và kết nối mạng để tiếp tục.'
      };
    }

    const dbHasPaid = Boolean(dbStatus && dbStatus.success && dbStatus.activated && dbStatus.isTrial === false);
    const dbPaidExpiryMs = dbHasPaid ? parseIsoMs(dbStatus.expiry) : 0;
    const centralHasPaid = Boolean(central.ok && central.activated && central.isTrial === false);
    const centralPaidExpiryMs = centralHasPaid ? central.expiryMs : 0;
    const ledgerPaidExpiryMs = ledger ? (Number(ledger.paidExpiresAt) || 0) : 0;

    const paidExpiryMs = Math.max(dbPaidExpiryMs, centralPaidExpiryMs, ledgerPaidExpiryMs);
    if (paidExpiryMs > effectiveNowMs) {
      const nextLedger = await writeLedger(fingerprint, {
        trialKey: (ledger && ledger.trialKey) || central.trialKey || '',
        firstTrialStartedAt: (ledger && ledger.firstTrialStartedAt) || central.firstActivatedAtMs || 0,
        trialExpiresAt: (ledger && ledger.trialExpiresAt) || 0,
        paidExpiresAt: paidExpiryMs,
        maxSeenUtcMs: effectiveNowMs,
        lastServerCheckMs: central.ok ? effectiveNowMs : ((ledger && ledger.lastServerCheckMs) || effectiveNowMs),
        status: 'ACTIVE'
      });
      const daysRemaining = Math.max(1, Math.ceil((paidExpiryMs - effectiveNowMs) / 86400000));
      return {
        success: true,
        activated: true,
        isTrial: false,
        trialExhausted: false,
        expiry: new Date(paidExpiryMs).toISOString(),
        daysRemaining,
        keyCount: Math.max(1, Number(dbStatus && dbStatus.keyCount) || 1),
        serverCheckedAt: new Date(effectiveNowMs).toISOString(),
        serverNowMs: effectiveNowMs,
        maxSeenUtcMs: nextLedger.maxSeenUtcMs,
        clockTampered
      };
    }

    // Kiểm tra giới hạn chạy ngoại tuyến cho bản dùng thử (tối đa 72h không đồng bộ máy chủ xPods.vn)
    const lastServerCheckMs = central.ok
      ? effectiveNowMs
      : ((ledger && Number(ledger.lastServerCheckMs)) || (trustedServerNowMs > 0 ? effectiveNowMs : 0));

    if (!central.ok && ledger && ledger.lastServerCheckMs > 0 && (effectiveNowMs - ledger.lastServerCheckMs) > TRIAL_OFFLINE_GRACE_MS) {
      await writeLedger(fingerprint, {
        ...(ledger || {}),
        maxSeenUtcMs: effectiveNowMs
      }).catch(() => {});
      return {
        success: false,
        activated: false,
        temporaryFailure: true,
        code: 'OFFLINE_GRACE_EXCEEDED',
        message: 'Phiên dùng thử đã ngoại tuyến quá 72 giờ. Vui lòng kết nối internet để xác thực thời hạn máy chủ xPods.vn.'
      };
    }

    const dbIsTrialOrUnset = !dbStatus || dbStatus.isTrial !== false;
    const dbTrialExpiryMs = (dbIsTrialOrUnset && dbStatus && dbStatus.expiry) ? parseIsoMs(dbStatus.expiry) : 0;
    const ledgerTrialExpiryMs = ledger ? (Number(ledger.trialExpiresAt) || 0) : 0;
    const centralTrialExpiryMs = (central.ok && central.isTrial) ? central.expiryMs : 0;

    // Quy tắc bất biến: luôn lấy mốc hết hạn SỚM NHẤT giữa máy chủ trung tâm và sổ phần cứng trên máy.
    // Khi đã có sổ phần cứng hoặc máy chủ trung tâm, CSDL mới tạo KHÔNG BAO GIỜ được nới lại 30 ngày.
    const candidateExpiries = [];
    if (centralTrialExpiryMs > 0) candidateExpiries.push(centralTrialExpiryMs);
    if (ledgerTrialExpiryMs > 0) candidateExpiries.push(ledgerTrialExpiryMs);
    if (candidateExpiries.length === 0 && dbTrialExpiryMs > 0) {
      candidateExpiries.push(Math.min(dbTrialExpiryMs, effectiveNowMs + TRIAL_DURATION_MS));
    }

    let authoritativeTrialExpiryMs = candidateExpiries.length > 0
      ? Math.min(...candidateExpiries)
      : 0;

    if (authoritativeTrialExpiryMs <= 0 && !central.ok) {
      return {
        success: false,
        activated: false,
        temporaryFailure: true,
        code: 'TRIAL_SERVER_UNREACHABLE',
        message: 'Không thể kết nối máy chủ bản quyền xPods.vn để xác thực dùng thử lần đầu. Vui lòng kiểm tra mạng và thử lại.'
      };
    }

    const trialKey = central.trialKey ||
      (ledger && ledger.trialKey) ||
      (dbStatus && dbStatus.trialKey) ||
      '';
    const firstTrialStartedAt = (ledger && ledger.firstTrialStartedAt) ||
      central.firstActivatedAtMs ||
      (authoritativeTrialExpiryMs > 0 ? Math.max(0, authoritativeTrialExpiryMs - TRIAL_DURATION_MS) : effectiveNowMs);

    const exhausted = Boolean(
      (central.ok && central.trialExhausted) ||
      (authoritativeTrialExpiryMs > 0 && authoritativeTrialExpiryMs <= effectiveNowMs) ||
      (central.ok && !central.activated)
    );

    const nextLedger = await writeLedger(fingerprint, {
      trialKey,
      firstTrialStartedAt,
      trialExpiresAt: authoritativeTrialExpiryMs,
      paidExpiresAt: ledgerPaidExpiryMs,
      maxSeenUtcMs: effectiveNowMs,
      lastServerCheckMs: central.ok ? effectiveNowMs : lastServerCheckMs,
      status: exhausted ? 'EXPIRED' : 'TRIAL'
    });

    if (exhausted) {
      return {
        success: true,
        activated: false,
        requiresActivation: true,
        isTrial: true,
        trialExhausted: true,
        trialKey,
        expiry: authoritativeTrialExpiryMs > 0 ? new Date(authoritativeTrialExpiryMs).toISOString() : '',
        daysRemaining: 0,
        serverCheckedAt: new Date(effectiveNowMs).toISOString(),
        serverNowMs: effectiveNowMs,
        maxSeenUtcMs: nextLedger.maxSeenUtcMs,
        clockTampered,
        message: (central.ok && central.message) ||
          'Thiết bị này đã hết 30 ngày dùng thử (mỗi máy chỉ được dùng thử 1 lần duy nhất). Vui lòng nhập Key bản quyền để tiếp tục.'
      };
    }

    const daysRemaining = Math.max(1, Math.ceil((authoritativeTrialExpiryMs - effectiveNowMs) / 86400000));
    return {
      success: true,
      activated: true,
      isTrial: true,
      trialExhausted: false,
      trialKey,
      expiry: new Date(authoritativeTrialExpiryMs).toISOString(),
      daysRemaining,
      keyCount: 1,
      serverCheckedAt: new Date(effectiveNowMs).toISOString(),
      serverNowMs: effectiveNowMs,
      maxSeenUtcMs: nextLedger.maxSeenUtcMs,
      clockTampered,
      message: (central.ok && central.message) || `Đang dùng thử (${daysRemaining} ngày còn lại).`
    };
  }

  async function recordPaidActivation({ fingerprint, result } = {}) {
    if (!result || result.success !== true || result.isTrial === true) return null;
    const paidMs = parseIsoMs(result.expiry);
    if (!paidMs) return null;
    const existing = await readLedger(fingerprint);
    const localNow = Number(nowFn());
    const serverMs = parseIsoMs(result.serverCheckedAt || result.serverNow);
    const effectiveNowMs = Math.max(localNow, serverMs, (existing && existing.maxSeenUtcMs) || 0);
    return writeLedger(fingerprint, {
      trialKey: (existing && existing.trialKey) || '',
      firstTrialStartedAt: (existing && existing.firstTrialStartedAt) || 0,
      trialExpiresAt: (existing && existing.trialExpiresAt) || 0,
      paidExpiresAt: Math.max(paidMs, (existing && existing.paidExpiresAt) || 0),
      maxSeenUtcMs: effectiveNowMs,
      lastServerCheckMs: effectiveNowMs,
      status: 'ACTIVE'
    });
  }

  return {
    readLedger,
    writeLedger,
    fetchCentralTrialStatus,
    reconcileActivationStatus,
    recordPaidActivation
  };
}

async function enforceFreshInstallResetIfNeeded({ userDataDir, resourcesPath, clearSessionStorage } = {}) {
  if (!userDataDir || !resourcesPath) {
    return { reset: false, reason: 'missing_paths' };
  }
  const markerPath = path.join(resourcesPath, 'install-marker.txt');
  let markerStat;
  let markerContent = '';
  try {
    markerStat = await fsp.stat(markerPath);
    markerContent = await fsp.readFile(markerPath, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return { reset: false, reason: 'no_marker' };
    }
    throw err;
  }

  const installSignature = crypto
    .createHash('sha256')
    .update(`${String(markerContent || '').trim()}:${Math.round(markerStat.mtimeMs)}`, 'utf8')
    .digest('hex');

  const statePath = path.join(userDataDir, 'install-state.json');
  try {
    const existingRaw = await fsp.readFile(statePath, 'utf8');
    const existing = JSON.parse(existingRaw);
    if (existing && existing.installSignature === installSignature) {
      return { reset: false, installSignature };
    }
  } catch (_) {}

  const filesToDelete = [
    'cloud-config.json',
    'supabase-secret.enc',
    'tenant-profile.json',
    'tenant-provisioning.json',
    'activation-cache.enc'
  ];
  await fsp.mkdir(userDataDir, { recursive: true });
  await Promise.all(filesToDelete.map(name => fsp.rm(path.join(userDataDir, name), { force: true })));

  if (typeof clearSessionStorage === 'function') {
    await clearSessionStorage();
  }

  await fsp.writeFile(
    statePath,
    JSON.stringify({ installSignature, appliedAt: new Date().toISOString() }),
    'utf8'
  );
  return { reset: true, installSignature };
}

module.exports = {
  TRIAL_AUTHORITY_URL,
  TRIAL_DURATION_MS,
  CLOCK_ROLLBACK_TOLERANCE_MS,
  TRIAL_OFFLINE_GRACE_MS,
  createTrialGuard,
  enforceFreshInstallResetIfNeeded,
  formatHardwareWebId
};
