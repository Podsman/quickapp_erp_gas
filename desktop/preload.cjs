const { contextBridge, ipcRenderer } = require('electron');

function getCurrentUrl() {
  try {
    return new URL(window.location.href);
  } catch {
    return null;
  }
}

function isCloudDesktopFrame() {
  const url = getCurrentUrl();
  return Boolean(url && url.protocol === 'app:' && url.hostname === 'xpods-minierp');
}

function isOnboardingPage() {
  const url = getCurrentUrl();
  return Boolean(url && url.protocol === 'app:' && url.hostname === 'xpods-minierp' && url.pathname === '/onboarding.html');
}

function isGasAppFrame() {
  const url = getCurrentUrl();
  return Boolean(
    url &&
    url.protocol === 'https:' &&
    (url.hostname === 'script.google.com' || url.hostname === 'script.googleusercontent.com') &&
    url.pathname.startsWith('/macros/')
  );
}

if (isCloudDesktopFrame()) {
  contextBridge.exposeInMainWorld('__xpodsRpcBridge', Object.freeze({
    invoke: (method, args, meta) => ipcRenderer.invoke('xpods:rpc', { method, args, meta }),
    downloadCloudFile: (url, sessionToken) => ipcRenderer.invoke('xpods:download-cloud-file', { url, sessionToken })
  }));

  contextBridge.exposeInMainWorld('quickappDesktop', Object.freeze({
    isCloudMode: true,
    openOnboarding: () => ipcRenderer.invoke('xpods:open-onboarding'),
    getOnboardingInfo: () => ipcRenderer.invoke('quickapp:get-onboarding-info'),
    getDeviceFingerprint: () => ipcRenderer.invoke('quickapp:get-device-fingerprint'),
    readActivationCache: () => ipcRenderer.invoke('quickapp:read-activation-cache'),
    writeActivationCache: cache => ipcRenderer.invoke('quickapp:write-activation-cache', cache),
    clearActivationCache: () => ipcRenderer.invoke('quickapp:clear-activation-cache'),
    readTenantProfile: () => ipcRenderer.invoke('quickapp:read-tenant-profile'),
    getAppVersion: () => ipcRenderer.invoke('quickapp:get-app-version'),
    checkForUpdates: () => ipcRenderer.invoke('quickapp:check-for-updates')
  }));
}

if (isOnboardingPage()) {
  contextBridge.exposeInMainWorld('xpodsOnboarding', Object.freeze({
    getState: () => ipcRenderer.invoke('xpods:onboarding-get-state'),
    testConnection: apiBaseUrl => ipcRenderer.invoke('xpods:onboarding-test-connection', { apiBaseUrl }),
    testSupabase: databaseUrl => ipcRenderer.invoke('xpods:onboarding-test-supabase', { databaseUrl }),
    testGasUrl: webAppUrl => ipcRenderer.invoke('xpods:onboarding-test-gas', { webAppUrl }),
    saveGasConfig: payload => ipcRenderer.invoke('xpods:onboarding-save-gas', payload),
    saveBranding: payload => ipcRenderer.invoke('xpods:onboarding-save-branding', payload),
    lookupTaxCode: payload => ipcRenderer.invoke('xpods:onboarding-lookup-tax', payload),
    createTenant: payload => ipcRenderer.invoke('xpods:onboarding-create-tenant', payload),
    joinTenant: payload => ipcRenderer.invoke('xpods:onboarding-join-tenant', payload),
    launchApp: () => ipcRenderer.invoke('xpods:onboarding-launch-app'),
    resetConfig: () => ipcRenderer.invoke('xpods:onboarding-reset-config')
  }));
}

if (isGasAppFrame()) {
  contextBridge.exposeInMainWorld('quickappDesktop', Object.freeze({
    isCloudMode: false,
    openOnboarding: () => ipcRenderer.invoke('xpods:open-onboarding'),
    getOnboardingInfo: () => ipcRenderer.invoke('quickapp:get-onboarding-info'),
    getDeviceFingerprint: () => ipcRenderer.invoke('quickapp:get-device-fingerprint'),
    readActivationCache: () => ipcRenderer.invoke('quickapp:read-activation-cache'),
    writeActivationCache: cache => ipcRenderer.invoke('quickapp:write-activation-cache', cache),
    clearActivationCache: () => ipcRenderer.invoke('quickapp:clear-activation-cache'),
    readTenantProfile: () => ipcRenderer.invoke('quickapp:read-tenant-profile'),
    authenticateGoogleAccount: () => ipcRenderer.invoke('quickapp:authenticate-google'),
    createTenantSpreadsheet: () => ipcRenderer.invoke('quickapp:create-tenant-spreadsheet'),
    saveTenantProfile: profile => ipcRenderer.invoke('quickapp:save-tenant-profile', profile),
    getAppVersion: () => ipcRenderer.invoke('quickapp:get-app-version'),
    checkForUpdates: () => ipcRenderer.invoke('quickapp:check-for-updates'),
    reloadApp: url => ipcRenderer.invoke('quickapp:reload-app', { url })
  }));

  // Lắng nghe yêu cầu tải lại từ iframe nội bộ Google Apps Script (tránh reload iframe con gây trắng màn hình)
  window.addEventListener('message', event => {
    const data = event && event.data;
    if (!data || data.type !== 'QUICKAPP_RELOAD_TOP') return;
    ipcRenderer.invoke('quickapp:reload-app', { url: String(data.url || '') }).catch(() => {});
  });
}
