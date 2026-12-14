const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { MessageChannel, Worker } = require('node:worker_threads');

const DEFAULT_ALLOWED_FETCH_HOSTS = [
  'www.xpods.vn',
  'xpods.vn',
  'api.vietqr.io',
  'api.frankfurter.dev',
  'portal.vietcombank.com.vn',
  'escodata.net',
  'generativelanguage.googleapis.com'
];

function isAllowedExternalUrl(rawUrl, extraHosts = []) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || ''));
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  const host = parsed.hostname.toLowerCase();
  if (!host || host === 'localhost' || host === '127.0.0.1' || host === '::1' ||
      host.startsWith('169.254.') || host.startsWith('10.') || host.startsWith('192.168.')) {
    return false;
  }
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return false;
  if (host.endsWith('.supabase.co')) return true;
  const allowed = DEFAULT_ALLOWED_FETCH_HOSTS.concat(extraHosts.map(h => String(h || '').toLowerCase()));
  return allowed.includes(host);
}

function resolveUnpackedPath(targetPath) {
  const str = String(targetPath || '');
  if (!str.includes('app.asar')) return str;
  const unpacked = str.replace(/app\.asar(?=[\\/]|$)/, 'app.asar.unpacked');
  return fs.existsSync(unpacked) ? unpacked : str;
}

class GasHostPool {
  constructor(options = {}) {
    this.storage = options.storage;
    if (!this.storage) {
      throw new Error('GasHostPool requires a storage driver.');
    }
    this.rootDir = resolveUnpackedPath(options.rootDir || path.resolve(__dirname, '..', '..'));
    const defaultPartials = resolveUnpackedPath(path.join(this.rootDir, 'dist-desktop', 'renderer', 'partials'));
    this.partialsDir = resolveUnpackedPath(options.partialsDir || (fs.existsSync(defaultPartials) ? defaultPartials : this.rootDir));
    this.gsFiles = options.gsFiles || fs.readdirSync(this.rootDir)
      .filter(f => f.endsWith('.gs'))
      .sort()
      .map(f => path.join(this.rootDir, f));
    this.poolSize = Math.max(1, Number(options.poolSize || process.env.GAS_WORKER_POOL_SIZE || Math.min(4, os.cpus().length || 2)));
    this.fetchImpl = options.fetchImpl || fetch;
    this.extraAllowedHosts = options.extraAllowedHosts || [];
    this.workers = [];
    this.idleWorkers = [];
    this.queue = [];
    this.publicFunctions = new Set();
    this.nextCallId = 1;
    this.closed = false;
  }

  async start() {
    if (this.workers.length > 0) return;
    const bootPromises = [];
    for (let i = 0; i < this.poolSize; i++) {
      bootPromises.push(this._spawnWorker());
    }
    await Promise.all(bootPromises);
  }

  _spawnWorker() {
    return new Promise((resolve, reject) => {
      const signalBuffer = new SharedArrayBuffer(4);
      const signal = new Int32Array(signalBuffer);
      const { port1, port2 } = new MessageChannel();

      const workerPath = resolveUnpackedPath(path.join(__dirname, 'gas-worker.cjs'));
      const worker = new Worker(workerPath, {
        workerData: {
          gsFiles: this.gsFiles,
          partialsDir: this.partialsDir,
          rootDir: this.rootDir,
          signalBuffer,
          port: port2
        },
        transferList: [port2]
      });

      const slot = {
        worker,
        port1,
        signal,
        busy: false,
        pendingRpc: null
      };

      port1.on('message', async msg => {
        try {
          const result = await this._handleBridgeOp(msg.op, msg.payload || {});
          port1.postMessage({ ok: true, result });
        } catch (error) {
          port1.postMessage({
            ok: false,
            code: error && error.code ? String(error.code) : undefined,
            error: String(error && error.message ? error.message : error)
          });
        } finally {
          Atomics.store(signal, 0, 1);
          Atomics.notify(signal, 0, 1);
        }
      });

      let initialized = false;
      worker.on('message', msg => {
        if (!initialized && msg && msg.ready) {
          initialized = true;
          if (Array.isArray(msg.publicFunctions)) {
            for (const fn of msg.publicFunctions) this.publicFunctions.add(fn);
          }
          this.workers.push(slot);
          this.idleWorkers.push(slot);
          resolve(slot);
          return;
        }
        if (slot.pendingRpc && msg && msg.id === slot.pendingRpc.id) {
          const pending = slot.pendingRpc;
          slot.pendingRpc = null;
          slot.busy = false;
          this._releaseSlot(slot);
          if (msg.ok) pending.resolve(msg.result);
          else {
            const err = new Error(msg.error || 'Worker RPC failed');
            if (msg.code) err.code = msg.code;
            pending.reject(err);
          }
        }
      });

      worker.on('error', err => {
        if (!initialized) {
          reject(err);
          return;
        }
        if (slot.pendingRpc) {
          const pending = slot.pendingRpc;
          slot.pendingRpc = null;
          pending.reject(err);
        }
      });

      worker.on('exit', code => {
        const idx = this.workers.indexOf(slot);
        if (idx >= 0) this.workers.splice(idx, 1);
        const idleIdx = this.idleWorkers.indexOf(slot);
        if (idleIdx >= 0) this.idleWorkers.splice(idleIdx, 1);
        port1.close();
        if (!initialized) {
          reject(new Error(`GAS worker exited during startup with code ${code}`));
        } else if (!this.closed && code !== 0) {
          this._spawnWorker().then(newSlot => this._drainQueue()).catch(() => {});
        }
      });
    });
  }

  async _handleBridgeOp(op, payload) {
    switch (op) {
      case 'sheets.list':
        return this.storage.listSheets(payload.tenantId);
      case 'sheets.get':
        return this.storage.getSheet(payload.tenantId, payload.sheetName);
      case 'sheets.saveBatch':
        return this.storage.saveSheetsBatch(payload.tenantId, payload.changes);
      case 'props.get':
        return this.storage.getProperty(payload.scope, payload.key);
      case 'props.set':
        return this.storage.setProperty(payload.scope, payload.key, payload.value);
      case 'props.delete':
        return this.storage.deleteProperty(payload.scope, payload.key);
      case 'cache.get':
        return this.storage.cacheGet(payload.key);
      case 'cache.put':
        return this.storage.cachePut(payload.key, payload.value, payload.ttlSeconds);
      case 'cache.remove':
        return this.storage.cacheRemove(payload.key);
      case 'lock.acquire':
        return this.storage.acquireLock(payload.lockName, payload.timeoutMs);
      case 'lock.release':
        return this.storage.releaseLock(payload.lockId);
      case 'documents.renderPdf':
        return require('./document-pdf.cjs').renderPdf(payload.blocks, payload.footer);
      case 'files.save':
        return this.storage.saveFile({
          fileId: payload.fileId,
          tenantId: payload.tenantId,
          fileName: payload.fileName,
          mimeType: payload.mimeType,
          content: Buffer.from(payload.contentBase64 || '', 'base64')
        });
      case 'files.get':
        return this.storage.getFile(payload.fileId);
      case 'files.trash':
        return this.storage.trashFile(payload.fileId);
      case 'backups.createSnapshot':
        return this.storage.createBackupSnapshot(payload);
      case 'http.fetch':
        return this._executeHttpFetch(payload.url, payload.options || {});
      case 'db.nowMs':
        return typeof this.storage.getServerNowMs === 'function' ? this.storage.getServerNowMs() : Date.now();
      default:
        throw new Error(`Unsupported bridge op: ${op}`);
    }
  }

  async _executeHttpFetch(url, options) {
    if (!isAllowedExternalUrl(url, this.extraAllowedHosts)) {
      throw new Error(`EXTERNAL_FETCH_BLOCKED: URL không nằm trong danh sách cho phép (${url}).`);
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const headers = { ...(options.headers || {}) };
      if (options.contentType && !headers['Content-Type'] && !headers['content-type']) {
        headers['Content-Type'] = options.contentType;
      }
      const method = String(options.method || 'GET').toUpperCase();
      const fetchOpts = {
        method,
        headers,
        signal: controller.signal
      };
      if (method !== 'GET' && method !== 'HEAD' && options.payload !== undefined) {
        fetchOpts.body = typeof options.payload === 'string'
          ? options.payload
          : JSON.stringify(options.payload);
      }
      const response = await this.fetchImpl(url, fetchOpts);
      const body = await response.text();
      const respHeaders = {};
      response.headers.forEach((v, k) => { respHeaders[k] = v; });
      return {
        statusCode: response.status,
        body,
        headers: respHeaders
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  _releaseSlot(slot) {
    if (this.closed) return;
    if (this.queue.length > 0) {
      const next = this.queue.shift();
      this._dispatchToSlot(slot, next.payload, next.resolve, next.reject);
    } else {
      this.idleWorkers.push(slot);
    }
  }

  _drainQueue() {
    while (this.queue.length > 0 && this.idleWorkers.length > 0) {
      const slot = this.idleWorkers.shift();
      const next = this.queue.shift();
      this._dispatchToSlot(slot, next.payload, next.resolve, next.reject);
    }
  }

  _dispatchToSlot(slot, payload, resolve, reject) {
    slot.busy = true;
    const id = this.nextCallId++;
    slot.pendingRpc = { id, resolve, reject };
    slot.worker.postMessage({ ...payload, id });
  }

  async _runWorkerMessage(payload) {
    if (this.closed) throw new Error('GasHostPool is closed.');
    await this.start();
    return new Promise((resolve, reject) => {
      if (this.idleWorkers.length > 0) {
        const slot = this.idleWorkers.shift();
        this._dispatchToSlot(slot, payload, resolve, reject);
      } else {
        this.queue.push({ payload, resolve, reject });
      }
    });
  }

  isPublicMethod(method) {
    return this.publicFunctions.has(String(method || ''));
  }

  async invoke(method, args = [], context = {}) {
    return this._runWorkerMessage({ type: 'rpc', method, args, context });
  }

  async bootstrapTenant(payload, context = {}) {
    return this._runWorkerMessage({ type: 'bootstrapTenant', args: [payload], context });
  }

  async getTenantCompanyProfile(tenantId) {
    return this._runWorkerMessage({
      type: 'getTenantCompanyProfile',
      args: [tenantId],
      context: { clientId: 'onboarding', tenantId }
    });
  }

  async lookupTax(mst) {
    return this._runWorkerMessage({ type: 'lookupTax', args: [mst], context: { clientId: 'onboarding' } });
  }

  async shutdown() {
    this.closed = true;
    while (this.queue.length) {
      const next = this.queue.shift();
      next.reject(new Error('GasHostPool shut down.'));
    }
    const terminations = this.workers.map(async slot => {
      try { slot.port1.close(); } catch (_) {}
      await slot.worker.terminate();
    });
    await Promise.all(terminations);
    this.workers = [];
    this.idleWorkers = [];
  }
}

module.exports = { GasHostPool, isAllowedExternalUrl };
