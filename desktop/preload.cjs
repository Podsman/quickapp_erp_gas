const { contextBridge, ipcRenderer } = require('electron');

function isQuickAppFrame() {
  try {
    const url = new URL(window.location.href);
    return url.protocol === 'https:' &&
      (url.hostname === 'script.google.com' || url.hostname === 'script.googleusercontent.com') &&
      url.pathname.startsWith('/macros/');
  } catch {
    return false;
  }
}

if (isQuickAppFrame()) {
  contextBridge.exposeInMainWorld('quickappDesktop', Object.freeze({
    getOnboardingInfo: () => ipcRenderer.invoke('quickapp:get-onboarding-info'),
    getDeviceFingerprint: () => ipcRenderer.invoke('quickapp:get-device-fingerprint'),
    readActivationCache: () => ipcRenderer.invoke('quickapp:read-activation-cache'),
    writeActivationCache: cache => ipcRenderer.invoke('quickapp:write-activation-cache', cache),
    clearActivationCache: () => ipcRenderer.invoke('quickapp:clear-activation-cache'),
    readTenantProfile: () => ipcRenderer.invoke('quickapp:read-tenant-profile'),
    authenticateGoogleAccount: () => ipcRenderer.invoke('quickapp:authenticate-google'),
    createTenantSpreadsheet: () => ipcRenderer.invoke('quickapp:create-tenant-spreadsheet'),
    saveTenantProfile: profile => ipcRenderer.invoke('quickapp:save-tenant-profile', profile)
  }));
}
