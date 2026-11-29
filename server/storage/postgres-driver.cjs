const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { Pool } = require('pg');
const {
  decryptSecret,
  deriveMasterKey,
  deserializeRows,
  encryptSecret,
  isSecretPropertyKey,
  serializeRows
} = require('../runtime/crypto-utils.cjs');

function shouldUseSsl(connectionString) {
  const sslMode = String(process.env.PGSSLMODE || '').trim().toLowerCase();
  if (sslMode === 'disable') return false;
  if (sslMode === 'require' || sslMode === 'verify-ca' || sslMode === 'verify-full') {
    return { rejectUnauthorized: false };
  }
  const url = String(connectionString || '');
  if (/localhost|127\.0\.0\.1/i.test(url)) return false;
  return { rejectUnauthorized: false };
}

class PostgresStorageDriver {
  constructor(options = {}) {
    const connectionString = String(options.connectionString || process.env.DATABASE_URL || '').trim();
    if (!connectionString) {
      throw new Error('DATABASE_URL is required when using PostgresStorageDriver.');
    }
    this.masterKey = deriveMasterKey(options.masterKey || process.env.CLOUD_MASTER_KEY);
    this.hasSqlEngine = true;
    this.pool = new Pool({
      connectionString,
      max: Number(options.maxConnections || process.env.PG_POOL_MAX || 15),
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 15000,
      ssl: options.ssl !== undefined ? options.ssl : shouldUseSsl(connectionString)
    });
    this.heldLockClients = new Map(); // lockId -> { client, lockName }
  }

  async init() {
    const migrationFiles = [
      '001_init.sql',
      '002_country_erp_au.sql',
      '003_country_erp_dynamic_schema.sql',
      '004_country_erp_us_eu_compliance.sql'
    ];
    for (const fileName of migrationFiles) {
      let migrationPath = path.join(__dirname, '..', 'migrations', fileName);
      if (migrationPath.includes('app.asar')) {
        const unpacked = migrationPath.replace(/app\.asar(?=[\\/]|$)/, 'app.asar.unpacked');
        if (fs.existsSync(unpacked)) migrationPath = unpacked;
      }
      if (!fs.existsSync(migrationPath)) continue;
      const sql = fs.readFileSync(migrationPath, 'utf8');
      await this.pool.query(sql);
    }
    return true;
  }

  async query(sql, params = []) {
    return this.pool.query(sql, params);
  }

  async ping() {
    await this.pool.query('SELECT 1');
    return true;
  }

  async getServerNowMs() {
    const res = await this.pool.query('SELECT (EXTRACT(EPOCH FROM NOW()) * 1000)::bigint AS now_ms');
    const raw = res && res.rows && res.rows[0] ? Number(res.rows[0].now_ms) : 0;
    return Number.isFinite(raw) && raw > 0 ? raw : Date.now();
  }

  _mapTenantRow(row) {
    if (!row) return null;
    return {
      tenantId: row.tenant_id,
      tenantCode: row.tenant_code,
      ownerEmail: row.owner_email,
      companyName: row.company_name,
      brandShortName: row.brand_short_name || '',
      brandLogoDataUrl: row.brand_logo_data_url || '',
      state: row.state,
      schemaVersion: row.schema_version,
      joinSecretHash: row.join_secret_hash,
      onboardingCompleted: row.onboarding_completed,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      lastError: row.last_error
    };
  }

  async createTenantRecord(record) {
    const tenantId = String(record.tenantId);
    const tenantCode = String(record.tenantCode).trim().toUpperCase();
    const ownerEmail = String(record.ownerEmail).trim().toLowerCase();
    const res = await this.pool.query(
      `INSERT INTO erp_tenants (
         tenant_id, tenant_code, owner_email, company_name, brand_short_name, brand_logo_data_url,
         state, schema_version, join_secret_hash, onboarding_completed, last_error
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING *`,
      [
        tenantId,
        tenantCode,
        ownerEmail,
        String(record.companyName || ''),
        String(record.brandShortName || ''),
        String(record.brandLogoDataUrl || ''),
        String(record.state || 'initializing'),
        String(record.schemaVersion || '1'),
        String(record.joinSecretHash || ''),
        Boolean(record.onboardingCompleted),
        String(record.lastError || '')
      ]
    );
    return this._mapTenantRow(res.rows[0]);
  }

  async findTenantByIdentifier(identifier) {
    const raw = String(identifier || '').trim();
    if (!raw) return null;
    const res = await this.pool.query(
      `SELECT * FROM erp_tenants
       WHERE tenant_id = $1 OR tenant_code = $2 OR owner_email = $3
       LIMIT 1`,
      [raw, raw.toUpperCase(), raw.toLowerCase()]
    );
    return this._mapTenantRow(res.rows[0]);
  }

  async updateTenantState(tenantId, patch) {
    const sets = [];
    const params = [];
    let idx = 1;
    if (patch.companyName !== undefined) {
      sets.push(`company_name = $${idx++}`);
      params.push(String(patch.companyName));
    }
    if (patch.brandShortName !== undefined) {
      sets.push(`brand_short_name = $${idx++}`);
      params.push(String(patch.brandShortName || ''));
    }
    if (patch.brandLogoDataUrl !== undefined) {
      sets.push(`brand_logo_data_url = $${idx++}`);
      params.push(String(patch.brandLogoDataUrl || ''));
    }
    if (patch.state !== undefined) {
      sets.push(`state = $${idx++}`);
      params.push(String(patch.state));
    }
    if (patch.schemaVersion !== undefined) {
      sets.push(`schema_version = $${idx++}`);
      params.push(String(patch.schemaVersion));
    }
    if (patch.joinSecretHash !== undefined) {
      sets.push(`join_secret_hash = $${idx++}`);
      params.push(String(patch.joinSecretHash));
    }
    if (patch.onboardingCompleted !== undefined) {
      sets.push(`onboarding_completed = $${idx++}`);
      params.push(Boolean(patch.onboardingCompleted));
    }
    if (patch.lastError !== undefined) {
      sets.push(`last_error = $${idx++}`);
      params.push(String(patch.lastError || ''));
    }
    sets.push('updated_at = NOW()');
    params.push(String(tenantId));
    const res = await this.pool.query(
      `UPDATE erp_tenants SET ${sets.join(', ')} WHERE tenant_id = $${idx} RETURNING *`,
      params
    );
    return this._mapTenantRow(res.rows[0]);
  }

  async listTenants() {
    const res = await this.pool.query('SELECT * FROM erp_tenants ORDER BY created_at DESC');
    return res.rows.map(r => this._mapTenantRow(r));
  }

  async listSheets(tenantId) {
    const res = await this.pool.query(
      `SELECT sheet_name, sheet_order, version
       FROM erp_sheets
       WHERE tenant_id = $1
       ORDER BY sheet_order ASC, sheet_name ASC`,
      [String(tenantId || '__GLOBAL__')]
    );
    return res.rows.map(r => ({
      name: r.sheet_name,
      order: r.sheet_order,
      version: r.version
    }));
  }

  async getSheet(tenantId, sheetName) {
    const res = await this.pool.query(
      `SELECT sheet_name, sheet_order, rows, version
       FROM erp_sheets
       WHERE tenant_id = $1 AND sheet_name = $2`,
      [String(tenantId || '__GLOBAL__'), String(sheetName)]
    );
    if (!res.rows.length) return null;
    const row = res.rows[0];
    return {
      name: row.sheet_name,
      order: row.sheet_order,
      rows: deserializeRows(row.rows),
      version: row.version
    };
  }

  async saveSheetsBatch(tenantId, changes) {
    if (!Array.isArray(changes) || !changes.length) return;
    const scopeId = String(tenantId || '__GLOBAL__');
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      for (const change of changes) {
        if (change.op === 'delete') {
          await client.query(
            'DELETE FROM erp_sheets WHERE tenant_id = $1 AND sheet_name = $2',
            [scopeId, String(change.sheetName)]
          );
        } else if (change.op === 'rename') {
          await client.query(
            `UPDATE erp_sheets
             SET sheet_name = $3, version = version + 1, updated_at = NOW()
             WHERE tenant_id = $1 AND sheet_name = $2`,
            [scopeId, String(change.sheetName), String(change.newName)]
          );
        } else if (change.op === 'reorder') {
          await client.query(
            `UPDATE erp_sheets
             SET sheet_order = $3, updated_at = NOW()
             WHERE tenant_id = $1 AND sheet_name = $2`,
            [scopeId, String(change.sheetName), Number(change.order)]
          );
        } else if (change.op === 'upsert') {
          const serializedJson = JSON.stringify(serializeRows(change.rows || []));
          const hasOrder = change.order !== undefined && Number.isFinite(Number(change.order));
          if (hasOrder) {
            await client.query(
              `INSERT INTO erp_sheets (tenant_id, sheet_name, sheet_order, rows, version, updated_at)
               VALUES ($1, $2, $3, $4::jsonb, 1, NOW())
               ON CONFLICT (tenant_id, sheet_name) DO UPDATE
               SET sheet_order = EXCLUDED.sheet_order,
                   rows = EXCLUDED.rows,
                   version = erp_sheets.version + 1,
                   updated_at = NOW()`,
              [scopeId, String(change.sheetName), Number(change.order), serializedJson]
            );
          } else {
            await client.query(
              `INSERT INTO erp_sheets (tenant_id, sheet_name, sheet_order, rows, version, updated_at)
               VALUES (
                 $1, $2,
                 COALESCE((SELECT MAX(sheet_order) + 1 FROM erp_sheets WHERE tenant_id = $1), 0),
                 $3::jsonb, 1, NOW()
               )
               ON CONFLICT (tenant_id, sheet_name) DO UPDATE
               SET rows = EXCLUDED.rows,
                   version = erp_sheets.version + 1,
                   updated_at = NOW()`,
              [scopeId, String(change.sheetName), serializedJson]
            );
          }
        }
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async getProperty(scope, key) {
    const res = await this.pool.query(
      'SELECT prop_value, is_encrypted FROM erp_properties WHERE scope = $1 AND prop_key = $2',
      [String(scope), String(key)]
    );
    if (!res.rows.length) return null;
    const row = res.rows[0];
    return row.is_encrypted ? decryptSecret(row.prop_value, this.masterKey) : row.prop_value;
  }

  async setProperty(scope, key, value) {
    const encrypted = isSecretPropertyKey(key);
    const stored = encrypted ? encryptSecret(String(value), this.masterKey) : String(value);
    await this.pool.query(
      `INSERT INTO erp_properties (scope, prop_key, prop_value, is_encrypted, updated_at)
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (scope, prop_key) DO UPDATE
       SET prop_value = EXCLUDED.prop_value,
           is_encrypted = EXCLUDED.is_encrypted,
           updated_at = NOW()`,
      [String(scope), String(key), stored, encrypted]
    );
  }

  async deleteProperty(scope, key) {
    await this.pool.query(
      'DELETE FROM erp_properties WHERE scope = $1 AND prop_key = $2',
      [String(scope), String(key)]
    );
  }

  async cacheGet(key) {
    const res = await this.pool.query(
      'SELECT cache_value FROM erp_cache WHERE cache_key = $1 AND expires_at > NOW()',
      [String(key)]
    );
    return res.rows.length ? res.rows[0].cache_value : null;
  }

  async cachePut(key, value, ttlSeconds = 600) {
    const ttl = Math.max(1, Number(ttlSeconds) || 600);
    await this.pool.query(
      `INSERT INTO erp_cache (cache_key, cache_value, expires_at)
       VALUES ($1, $2, NOW() + ($3 * INTERVAL '1 second'))
       ON CONFLICT (cache_key) DO UPDATE
       SET cache_value = EXCLUDED.cache_value,
           expires_at = EXCLUDED.expires_at`,
      [String(key), String(value), ttl]
    );
  }

  async cacheRemove(key) {
    await this.pool.query('DELETE FROM erp_cache WHERE cache_key = $1', [String(key)]);
  }

  async acquireLock(lockName, timeoutMs = 10000) {
    const key = String(lockName || '__GLOBAL__');
    const waitMs = Math.max(1, Number(timeoutMs) || 10000);
    const deadline = Date.now() + waitMs;
    const client = await this.pool.connect();
    try {
      while (true) {
        const res = await client.query('SELECT pg_try_advisory_lock(hashtext($1)) AS acquired', [key]);
        if (res.rows[0] && res.rows[0].acquired === true) {
          const lockId = crypto.randomUUID();
          this.heldLockClients.set(lockId, { client, lockName: key });
          return lockId;
        }
        if (Date.now() >= deadline) {
          throw new Error(`LOCK_TIMEOUT: Không lấy được khóa đồng thời (${key}) sau ${waitMs}ms.`);
        }
        await new Promise(resolve => setTimeout(resolve, 25));
      }
    } catch (error) {
      client.release();
      throw error;
    }
  }

  async releaseLock(lockId) {
    const entry = this.heldLockClients.get(lockId);
    if (!entry) return;
    this.heldLockClients.delete(lockId);
    try {
      await entry.client.query('SELECT pg_advisory_unlock(hashtext($1))', [entry.lockName]);
    } catch (_) {
      // Ignore unlock errors if connection already closed
    } finally {
      entry.client.release();
    }
  }

  async saveFile({ fileId, tenantId, fileName, mimeType, content }) {
    const id = String(fileId || crypto.randomUUID().replace(/-/g, ''));
    const buffer = Buffer.isBuffer(content) ? content : Buffer.from(String(content || ''), 'utf8');
    const res = await this.pool.query(
      `INSERT INTO erp_files (file_id, tenant_id, file_name, mime_type, content, trashed)
       VALUES ($1, $2, $3, $4, $5, FALSE)
       ON CONFLICT (file_id) DO UPDATE
       SET file_name = EXCLUDED.file_name,
           mime_type = EXCLUDED.mime_type,
           content = EXCLUDED.content,
           trashed = FALSE
       RETURNING file_id, tenant_id, file_name, mime_type, content, trashed, created_at`,
      [id, String(tenantId), String(fileName), String(mimeType || 'application/octet-stream'), buffer]
    );
    const row = res.rows[0];
    return {
      fileId: row.file_id,
      tenantId: row.tenant_id,
      fileName: row.file_name,
      mimeType: row.mime_type,
      content: row.content,
      trashed: row.trashed,
      createdAt: row.created_at
    };
  }

  async getFile(fileId) {
    const res = await this.pool.query(
      'SELECT file_id, tenant_id, file_name, mime_type, content, trashed, created_at FROM erp_files WHERE file_id = $1',
      [String(fileId)]
    );
    if (!res.rows.length) return null;
    const row = res.rows[0];
    return {
      fileId: row.file_id,
      tenantId: row.tenant_id,
      fileName: row.file_name,
      mimeType: row.mime_type,
      content: row.content,
      trashed: row.trashed,
      createdAt: row.created_at
    };
  }

  async trashFile(fileId) {
    await this.pool.query('UPDATE erp_files SET trashed = TRUE WHERE file_id = $1', [String(fileId)]);
  }

  async createBackupSnapshot({ tenantId, backupId, backupName, createdBy }) {
    const scopeId = String(tenantId);
    const res = await this.pool.query(
      `SELECT sheet_name, sheet_order, rows
       FROM erp_sheets
       WHERE tenant_id = $1
       ORDER BY sheet_order ASC, sheet_name ASC`,
      [scopeId]
    );
    let totalRows = 0;
    const sheets = res.rows.map(r => {
      const rows = Array.isArray(r.rows) ? r.rows : [];
      totalRows += rows.length;
      return { name: r.sheet_name, order: r.sheet_order, rows };
    });
    const payload = JSON.stringify({
      version: 1,
      tenantId: scopeId,
      backupId: String(backupId),
      backupName: String(backupName),
      createdAt: new Date().toISOString(),
      sheets
    });
    const snapshotGz = zlib.gzipSync(Buffer.from(payload, 'utf8'), { level: 6 });
    const insertRes = await this.pool.query(
      `INSERT INTO erp_backups (backup_id, tenant_id, backup_name, sheets_count, total_rows, snapshot_gz, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING created_at`,
      [String(backupId), scopeId, String(backupName), sheets.length, totalRows, snapshotGz, String(createdBy || '')]
    );
    return {
      backupId: String(backupId),
      sheetsCount: sheets.length,
      totalRows,
      createdAt: insertRes.rows[0].created_at
    };
  }

  async getBackup(backupId) {
    const res = await this.pool.query(
      `SELECT backup_id, tenant_id, backup_name, sheets_count, total_rows, snapshot_gz, created_by, created_at
       FROM erp_backups WHERE backup_id = $1`,
      [String(backupId)]
    );
    if (!res.rows.length) return null;
    const r = res.rows[0];
    return {
      backupId: r.backup_id,
      tenantId: r.tenant_id,
      backupName: r.backup_name,
      sheetsCount: r.sheets_count,
      totalRows: r.total_rows,
      snapshotGz: r.snapshot_gz,
      createdBy: r.created_by,
      createdAt: r.created_at
    };
  }

  async close() {
    for (const [lockId] of this.heldLockClients.entries()) {
      await this.releaseLock(lockId);
    }
    await this.pool.end();
  }
}

module.exports = { PostgresStorageDriver };
