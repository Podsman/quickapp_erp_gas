(function () {
  function safeLocalGet(key) {
    try {
      return typeof localStorage !== 'undefined' ? (localStorage.getItem(key) || '') : '';
    } catch {
      return '';
    }
  }

  function safeSessionGet(key) {
    try {
      return typeof sessionStorage !== 'undefined' ? (sessionStorage.getItem(key) || '') : '';
    } catch {
      return '';
    }
  }

  function getClientTimeZone() {
    try {
      if (typeof window !== 'undefined' && window.ERPDateTime && typeof window.ERPDateTime.getActiveTimeZone === 'function') {
        const tz = window.ERPDateTime.getActiveTimeZone();
        if (tz) return String(tz);
      }
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    } catch {
      return 'UTC';
    }
  }

  const NON_RPC_PROPS = new Set([
    'then',
    'catch',
    'finally',
    'toJSON',
    'valueOf',
    'toString',
    'constructor',
    'prototype',
    '__proto__'
  ]);

  function createRunProxy(options = {}) {
    const opts = {
      success: typeof options.success === 'function' ? options.success : null,
      failure: typeof options.failure === 'function' ? options.failure : null,
      userObject: options.userObject
    };

    const target = Object.create(null);
    return new Proxy(target, {
      has(_t, prop) {
        if (typeof prop === 'symbol' || NON_RPC_PROPS.has(prop)) return false;
        return true;
      },
      get(_t, prop) {
        if (typeof prop === 'symbol' || NON_RPC_PROPS.has(prop)) return undefined;
        if (prop === 'withSuccessHandler') {
          return function (fn) {
            return createRunProxy({ ...opts, success: fn });
          };
        }
        if (prop === 'withFailureHandler') {
          return function (fn) {
            return createRunProxy({ ...opts, failure: fn });
          };
        }
        if (prop === 'withUserObject') {
          return function (obj) {
            return createRunProxy({ ...opts, userObject: obj });
          };
        }
        return function (...args) {
          const bridge = typeof window !== 'undefined' ? window.__xpodsRpcBridge : null;
          if (!bridge || typeof bridge.invoke !== 'function') {
            const missingErr = new Error('Không tìm thấy cầu nối Cloud RPC trong ứng dụng desktop.');
            if (opts.failure) opts.failure(missingErr, opts.userObject);
            return;
          }
          const meta = {
            sessionToken: safeSessionGet('purchaseSession'),
            tenantEmail: safeLocalGet('quickapp_tenant_email'),
            webId: (typeof window !== 'undefined' && window.quickappDeviceWebId) || safeLocalGet('quickapp_web_id'),
            timeZone: getClientTimeZone()
          };
          Promise.resolve()
            .then(() => bridge.invoke(String(prop), args, meta))
            .then(result => {
              if (opts.success) opts.success(result, opts.userObject);
            })
            .catch(err => {
              const normalizedErr = err instanceof Error ? err : new Error(String(err || 'Cloud RPC failed.'));
              if (opts.failure) opts.failure(normalizedErr, opts.userObject);
              else console.error(`[xPods Cloud RPC] ${String(prop)} failed:`, normalizedErr);
            });
        };
      }
    });
  }

  function installCloudWindowOpenInterceptor() {
    if (typeof window === 'undefined' || typeof window.open !== 'function') return;
    const nativeOpen = window.open.bind(window);
    window.open = function (url, target, features) {
      const text = String(url || '').trim();
      const bridge = window.__xpodsRpcBridge;
      if (bridge && typeof bridge.downloadCloudFile === 'function' &&
          (/^\/api\/(?:files|backups)\//.test(text) || /^app:\/\/xpods-minierp\/api\/(?:files|backups)\//.test(text))) {
        const cleanPath = text.replace(/^app:\/\/xpods-minierp/, '');
        bridge.downloadCloudFile(cleanPath, safeSessionGet('purchaseSession')).catch(err => {
          console.error('[xPods Cloud Download] failed:', err);
          if (typeof window.showToast === 'function') {
            window.showToast(err && err.message || 'Không tải được tệp từ Cloud.', 'error');
          }
        });
        return null;
      }
      return nativeOpen(url, target, features);
    };
  }

  if (typeof window !== 'undefined') {
    const existingGoogle = (window.google && typeof window.google === 'object') ? window.google : {};
    const existingScript = (existingGoogle.script && typeof existingGoogle.script === 'object') ? existingGoogle.script : {};
    if (!existingScript.run) {
      existingScript.run = createRunProxy();
      existingGoogle.script = existingScript;
      window.google = existingGoogle;
    }
    installCloudWindowOpenInterceptor();
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { createRunProxy };
  }
})();
