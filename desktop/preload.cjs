const { contextBridge, ipcRenderer } = require('electron');

function isCloudDesktopFrame() {
  try {
    const url = new URL(window.location.href);
    return url.protocol === 'app:' && url.hostname === 'xpods-minierp';
  } catch {
    return false;
  }
}

function isOnboardingPage() {
  try {
    const url = new URL(window.location.href);
    return isCloudDesktopFrame() && url.pathname === '/onboarding.html';
  } catch {
    return false;
  }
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
    readTenantProfile: () => ipcRenderer.invoke('quickapp:read-tenant-profile')
  }));
}

if (isOnboardingPage()) {
  contextBridge.exposeInMainWorld('xpodsOnboarding', Object.freeze({
    getState: () => ipcRenderer.invoke('xpods:onboarding-get-state'),
    testConnection: apiBaseUrl => ipcRenderer.invoke('xpods:onboarding-test-connection', { apiBaseUrl }),
    lookupTaxCode: (apiBaseUrl, taxCode) => ipcRenderer.invoke('xpods:onboarding-lookup-tax', { apiBaseUrl, taxCode }),
    createTenant: payload => ipcRenderer.invoke('xpods:onboarding-create-tenant', payload),
    joinTenant: payload => ipcRenderer.invoke('xpods:onboarding-join-tenant', payload),
    launchApp: () => ipcRenderer.invoke('xpods:onboarding-launch-app'),
    resetConfig: () => ipcRenderer.invoke('xpods:onboarding-reset-config')
  }));
}
