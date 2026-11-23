const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const {
  deriveSharedSupabaseMasterKey,
  validatePostgresUrl
} = require('./cloud-config.cjs');
const { startCloudServer } = require('../server/index.cjs');
const { PostgresStorageDriver } = require('../server/storage/postgres-driver.cjs');

function createSupabaseDirectManager(options = {}) {
  const userDataDir = options.userDataDir;
  if (!userDataDir) {
    throw new Error('createSupabaseDirectManager requires userDataDir.');
  }
  const rootDir = options.rootDir || path.resolve(__dirname, '..');
  const secretPath = path.join(userDataDir, 'supabase-secret.enc');

  const cryptoBackend = options.cryptoBackend || (() => {
    const { safeStorage } = require('electron');
    return {
      isAvailable: () => safeStorage.isEncryptionAvailable(),
      encrypt: plaintext => safeStorage.encryptString(String(plaintext)),
      decrypt: buffer => safeStorage.decryptString(buffer)
    };
  })();

  const storageFactory = options.storageFactory || (({ databaseUrl, masterKey }) =>
    new PostgresStorageDriver({ connectionString: databaseUrl, masterKey })
  );

  let activeServer = null;
  let activeKeySignature = '';

  function hasSupabaseSecret() {
    return fs.existsSync(secretPath);
  }

  async function readSupabaseSecret() {
    if (!cryptoBackend.isAvailable()) {
      throw new Error('Mã hóa bảo mật hệ điều hành (DPAPI) hiện không khả dụng.');
    }
    try {
      const encrypted = await fsp.readFile(secretPath);
      const parsed = JSON.parse(cryptoBackend.decrypt(encrypted));
      if (!parsed || typeof parsed.databaseUrl !== 'string' || !parsed.databaseUrl.trim()) {
        throw new Error('Dữ liệu kết nối Supabase đã lưu không hợp lệ.');
      }
      return {
        databaseUrl: parsed.databaseUrl.trim(),
        customMasterKey: String(parsed.customMasterKey || '').trim()
      };
    } catch (err) {
      if (err && err.code === 'ENOENT') return null;
      throw new Error('Không giải mã được chuỗi kết nối Supabase đã lưu trên máy.');
    }
  }

  async function writeSupabaseSecret({ databaseUrl, customMasterKey = '' }) {
    const parsed = validatePostgresUrl(databaseUrl);
    if (!cryptoBackend.isAvailable()) {
      throw new Error('Mã hóa bảo mật hệ điều hành (DPAPI) hiện không khả dụng.');
    }
    await fsp.mkdir(userDataDir, { recursive: true });
    const payload = JSON.stringify({
      databaseUrl: parsed.uri,
      customMasterKey: String(customMasterKey || '').trim()
    });
    const encrypted = cryptoBackend.encrypt(payload);
    const temporary = `${secretPath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    await fsp.writeFile(temporary, encrypted, { flag: 'wx' });
    try {
      await fsp.rename(temporary, secretPath);
    } catch (err) {
      await fsp.rm(temporary, { force: true });
      throw err;
    }
    return parsed;
  }

  async function clearSupabaseSecret() {
    await fsp.rm(secretPath, { force: true });
  }

  async function testDirectSupabaseConnection(databaseUrl) {
    const parsed = validatePostgresUrl(databaseUrl);
    const driver = storageFactory({
      databaseUrl: parsed.uri,
      masterKey: deriveSharedSupabaseMasterKey(parsed.uri)
    });
    try {
      await driver.ping();
      await driver.init();
      let warning = '';
      if (parsed.isSupabaseTransactionPooler) {
        warning = 'Đang dùng Transaction Pooler (cổng 6543); khuyến nghị chuyển sang Session pooler (cổng 5432) để khóa đồng thời pg_advisory_lock ổn định khi nhiều máy cùng thao tác.';
      } else if (parsed.isSupabaseDirectIpv6) {
        warning = 'Lưu ý: Direct connection db.*.supabase.co thường dùng IPv6; nếu máy trạm khác mạng bị lỗi kết nối, hãy chuyển sang Session pooler (cổng 5432).';
      }
      return {
        ok: true,
        host: parsed.host,
        port: parsed.port,
        database: parsed.database,
        warning
      };
    } finally {
      await driver.close().catch(() => {});
    }
  }

  async function ensureEmbeddedServer(databaseUrl, customMasterKey = '') {
    const parsed = validatePostgresUrl(databaseUrl);
    const custom = String(customMasterKey || '').trim();
    const signature = `${parsed.uri}\u0000${custom}`;
    if (activeServer && activeKeySignature === signature) {
      return {
        url: activeServer.url,
        localAuthToken: activeServer.localAuthToken
      };
    }

    await stopEmbeddedServer();

    const localAuthToken = crypto.randomBytes(32).toString('hex');
    const masterKey = deriveSharedSupabaseMasterKey(parsed.uri, custom);
    const storage = storageFactory({
      databaseUrl: parsed.uri,
      masterKey
    });

    const started = await startCloudServer({
      port: 0,
      listenHost: '127.0.0.1',
      storage,
      localAuthToken,
      poolSize: 1,
      rootDir
    });

    activeServer = {
      ...started,
      localAuthToken
    };
    activeKeySignature = signature;

    return {
      url: activeServer.url,
      localAuthToken: activeServer.localAuthToken
    };
  }

  async function stopEmbeddedServer() {
    if (!activeServer) return;
    const prev = activeServer;
    activeServer = null;
    activeKeySignature = '';
    await prev.stop().catch(() => {});
  }

  return {
    clearSupabaseSecret,
    ensureEmbeddedServer,
    hasSupabaseSecret,
    readSupabaseSecret,
    stopEmbeddedServer,
    testDirectSupabaseConnection,
    writeSupabaseSecret
  };
}

module.exports = { createSupabaseDirectManager };
