const crypto = require('node:crypto');
const zlib = require('node:zlib');
const {
  decryptSecret,
  deriveMasterKey,
  deserializeRows,
  encryptSecret,
  isSecretPropertyKey,
  serializeRows
} = require('../runtime/crypto-utils.cjs');

class MemoryStorageDriver {
  constructor(options = {}) {
    this.masterKey = deriveMasterKey(options.masterKey || process.env.CLOUD_MASTER_KEY);
    this.tenants = new Map();
    this.sheets = new Map(); // tenantId -> Map(sheetName -> { name, order, rows, version, updatedAt })
    this.properties = new Map(); // `${scope}\u0000${key}` -> { value, isEncrypted, updatedAt }
    this.cache = new Map(); // key -> { value, expiresAtMs }
    this.files = new Map();
    this.backups = new Map();
    this.locks = new Map(); // lockName -> { holderId, queue: [] }
    this.heldLocks = new Map(); // lockId -> lockName
  }

  async init() {
    return true;
  }

  async ping() {
    return true;
  }

  async getServerNowMs() {
    return Date.now();
  }

  async createTenantRecord(record) {
    const now = new Date();
    const tenantId = String(record.tenantId);
    const tenantCode = String(record.tenantCode).trim().toUpperCase();
    const ownerEmail = String(record.ownerEmail).trim().toLowerCase();
    for (const existing of this.tenants.values()) {
      if (existing.tenantCode === tenantCode) {
        throw new Error('TENANT_CODE_EXISTS: Mã doanh nghiệp đã tồn tại.');
      }
      if (existing.ownerEmail === ownerEmail) {
        throw new Error('TENANT_EMAIL_EXISTS: Email doanh nghiệp đã được đăng ký.');
      }
    }
    const entry = {
      tenantId,
      tenantCode,
      ownerEmail,
      companyName: String(record.companyName || ''),
      brandShortName: String(record.brandShortName || ''),
      brandLogoDataUrl: String(record.brandLogoDataUrl || ''),
      state: String(record.state || 'initializing'),
      schemaVersion: String(record.schemaVersion || '1'),
      joinSecretHash: String(record.joinSecretHash || ''),
      onboardingCompleted: Boolean(record.onboardingCompleted),
      createdAt: now,
      updatedAt: now,
      lastError: String(record.lastError || '')
    };
    this.tenants.set(tenantId, entry);
    return { ...entry };
  }

  async findTenantByIdentifier(identifier) {
    const raw = String(identifier || '').trim();
    if (!raw) return null;
    const lower = raw.toLowerCase();
    const upper = raw.toUpperCase();
    for (const t of this.tenants.values()) {
      if (t.tenantId === raw || t.tenantCode === upper || t.ownerEmail === lower) {
        return { ...t };
      }
    }
    return null;
  }

  async updateTenantState(tenantId, patch) {
    const existing = this.tenants.get(String(tenantId));
    if (!existing) return null;
    if (patch.companyName !== undefined) existing.companyName = String(patch.companyName);
    if (patch.brandShortName !== undefined) existing.brandShortName = String(patch.brandShortName || '');
    if (patch.brandLogoDataUrl !== undefined) existing.brandLogoDataUrl = String(patch.brandLogoDataUrl || '');
    if (patch.state !== undefined) existing.state = String(patch.state);
    if (patch.schemaVersion !== undefined) existing.schemaVersion = String(patch.schemaVersion);
    if (patch.joinSecretHash !== undefined) existing.joinSecretHash = String(patch.joinSecretHash);
    if (patch.onboardingCompleted !== undefined) existing.onboardingCompleted = Boolean(patch.onboardingCompleted);
    if (patch.lastError !== undefined) existing.lastError = String(patch.lastError || '');
    existing.updatedAt = new Date();
    return { ...existing };
  }

  async listTenants() {
    return Array.from(this.tenants.values()).map(t => ({ ...t }));
  }

  _tenantSheetMap(tenantId) {
    const key = String(tenantId || '__GLOBAL__');
    let map = this.sheets.get(key);
    if (!map) {
      map = new Map();
      this.sheets.set(key, map);
    }
    return map;
  }

  async listSheets(tenantId) {
    const map = this._tenantSheetMap(tenantId);
    return Array.from(map.values())
      .sort((a, b) => a.order - b.order)
      .map(s => ({ name: s.name, order: s.order, version: s.version }));
  }

  async getSheet(tenantId, sheetName) {
    const map = this._tenantSheetMap(tenantId);
    const sheet = map.get(String(sheetName));
    if (!sheet) return null;
    return {
      name: sheet.name,
      order: sheet.order,
      rows: deserializeRows(sheet.rows),
      version: sheet.version
    };
  }

  async saveSheetsBatch(tenantId, changes) {
    if (!Array.isArray(changes) || !changes.length) return;
    const map = this._tenantSheetMap(tenantId);
    const now = new Date();
    for (const change of changes) {
      if (change.op === 'delete') {
        map.delete(String(change.sheetName));
      } else if (change.op === 'rename') {
        const existing = map.get(String(change.sheetName));
        if (existing) {
          map.delete(String(change.sheetName));
          existing.name = String(change.newName);
          existing.version += 1;
          existing.updatedAt = now;
          map.set(existing.name, existing);
        }
      } else if (change.op === 'reorder') {
        const existing = map.get(String(change.sheetName));
        if (existing && Number.isFinite(Number(change.order))) {
          existing.order = Number(change.order);
          existing.updatedAt = now;
        }
      } else if (change.op === 'upsert') {
        const name = String(change.sheetName);
        const existing = map.get(name);
        const serialized = serializeRows(change.rows || []);
        if (existing) {
          if (change.order !== undefined) existing.order = Number(change.order);
          existing.rows = serialized;
          existing.version += 1;
          existing.updatedAt = now;
        } else {
          map.set(name, {
            name,
            order: change.order !== undefined ? Number(change.order) : map.size,
            rows: serialized,
            version: 1,
            updatedAt: now
          });
        }
      }
    }
  }

  async getProperty(scope, key) {
    const composite = `${String(scope)}\u0000${String(key)}`;
    const entry = this.properties.get(composite);
    if (!entry) return null;
    return entry.isEncrypted ? decryptSecret(entry.value, this.masterKey) : entry.value;
  }

  async setProperty(scope, key, value) {
    const composite = `${String(scope)}\u0000${String(key)}`;
    const encrypted = isSecretPropertyKey(key);
    const stored = encrypted ? encryptSecret(String(value), this.masterKey) : String(value);
    this.properties.set(composite, { value: stored, isEncrypted: encrypted, updatedAt: new Date() });
  }

  async deleteProperty(scope, key) {
    const composite = `${String(scope)}\u0000${String(key)}`;
    this.properties.delete(composite);
  }

  async cacheGet(key) {
    const entry = this.cache.get(String(key));
    if (!entry) return null;
    if (entry.expiresAtMs <= Date.now()) {
      this.cache.delete(String(key));
      return null;
    }
    return entry.value;
  }

  async cachePut(key, value, ttlSeconds = 600) {
    const ttl = Math.max(1, Number(ttlSeconds) || 600);
    this.cache.set(String(key), {
      value: String(value),
      expiresAtMs: Date.now() + ttl * 1000
    });
  }

  async cacheRemove(key) {
    this.cache.delete(String(key));
  }

  async acquireLock(lockName, timeoutMs = 10000) {
    const key = String(lockName || '__GLOBAL__');
    let state = this.locks.get(key);
    if (!state) {
      state = { held: false, queue: [] };
      this.locks.set(key, state);
    }
    const lockId = crypto.randomUUID();
    if (!state.held) {
      state.held = true;
      this.heldLocks.set(lockId, key);
      return lockId;
    }
    const waitMs = Math.max(1, Number(timeoutMs) || 10000);
    await new Promise((resolve, reject) => {
      const waiter = { resolve, reject, timer: null };
      waiter.timer = setTimeout(() => {
        const idx = state.queue.indexOf(waiter);
        if (idx >= 0) state.queue.splice(idx, 1);
        reject(new Error(`LOCK_TIMEOUT: Không lấy được khóa đồng thời (${key}) sau ${waitMs}ms.`));
      }, waitMs);
      state.queue.push(waiter);
    });
    this.heldLocks.set(lockId, key);
    return lockId;
  }

  async releaseLock(lockId) {
    const key = this.heldLocks.get(lockId);
    if (!key) return;
    this.heldLocks.delete(lockId);
    const state = this.locks.get(key);
    if (!state) return;
    if (state.queue.length > 0) {
      const next = state.queue.shift();
      clearTimeout(next.timer);
      next.resolve();
    } else {
      state.held = false;
    }
  }

  async saveFile({ fileId, tenantId, fileName, mimeType, content }) {
    const id = String(fileId || crypto.randomUUID().replace(/-/g, ''));
    const entry = {
      fileId: id,
      tenantId: String(tenantId),
      fileName: String(fileName),
      mimeType: String(mimeType || 'application/octet-stream'),
      content: Buffer.isBuffer(content) ? Buffer.from(content) : Buffer.from(String(content || ''), 'utf8'),
      trashed: false,
      createdAt: new Date()
    };
    this.files.set(id, entry);
    return { ...entry };
  }

  async getFile(fileId) {
    const entry = this.files.get(String(fileId));
    if (!entry) return null;
    return { ...entry };
  }

  async trashFile(fileId) {
    const entry = this.files.get(String(fileId));
    if (entry) entry.trashed = true;
  }

  async createBackupSnapshot({ tenantId, backupId, backupName, createdBy }) {
    const map = this._tenantSheetMap(tenantId);
    const ordered = Array.from(map.values()).sort((a, b) => a.order - b.order);
    let totalRows = 0;
    const sheets = ordered.map(s => {
      totalRows += Array.isArray(s.rows) ? s.rows.length : 0;
      return { name: s.name, order: s.order, rows: s.rows };
    });
    const payload = JSON.stringify({
      version: 1,
      tenantId: String(tenantId),
      backupId: String(backupId),
      backupName: String(backupName),
      createdAt: new Date().toISOString(),
      sheets
    });
    const snapshotGz = zlib.gzipSync(Buffer.from(payload, 'utf8'), { level: 6 });
    const entry = {
      backupId: String(backupId),
      tenantId: String(tenantId),
      backupName: String(backupName),
      sheetsCount: sheets.length,
      totalRows,
      snapshotGz,
      createdBy: String(createdBy || ''),
      createdAt: new Date()
    };
    this.backups.set(entry.backupId, entry);
    return {
      backupId: entry.backupId,
      sheetsCount: entry.sheetsCount,
      totalRows: entry.totalRows,
      createdAt: entry.createdAt
    };
  }

  async getBackup(backupId) {
    const entry = this.backups.get(String(backupId));
    if (!entry) return null;
    return { ...entry };
  }

  async close() {
    for (const state of this.locks.values()) {
      while (state.queue.length) {
        const waiter = state.queue.shift();
        clearTimeout(waiter.timer);
        waiter.reject(new Error('Storage closed.'));
      }
      state.held = false;
    }
    this.heldLocks.clear();
  }
}

module.exports = { MemoryStorageDriver };
