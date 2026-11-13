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
    getDeviceFingerprint: () => ipcRenderer.invoke('quickapp:get-device-fingerprint'),
    readActivationCache: () => ipcRenderer.invoke('quickapp:read-activation-cache'),
    writeActivationCache: cache => ipcRenderer.invoke('quickapp:write-activation-cache', cache),
    clearActivationCache: () => ipcRenderer.invoke('quickapp:clear-activation-cache')
  }));
}
