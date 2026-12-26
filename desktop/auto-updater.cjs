const DEFAULT_CHECK_INTERVAL_MS = 2 * 60 * 60 * 1000; // 2 hours
const DEFAULT_INITIAL_DELAY_MS = 12 * 1000; // 12 seconds after startup

function createDesktopAutoUpdater({
  app,
  dialog,
  getMainWindow,
  productName = 'Annam Gourmet Distribution System',
  updaterLoader,
  checkIntervalMs = DEFAULT_CHECK_INTERVAL_MS,
  initialDelayMs = DEFAULT_INITIAL_DELAY_MS
}) {
  let updater = null;
  let initialized = false;
  let checkInFlight = false;
  let manualCheckActive = false;
  let periodicTimer = null;
  let initialTimer = null;

  function loadUpdater() {
    if (updater) return updater;
    if (typeof updaterLoader === 'function') {
      updater = updaterLoader();
      return updater;
    }
    const mod = require('electron-updater');
    updater = mod && mod.autoUpdater ? mod.autoUpdater : null;
    return updater;
  }

  function showInfoDialog(options) {
    const win = typeof getMainWindow === 'function' ? getMainWindow() : null;
    if (win && !win.isDestroyed()) {
      return dialog.showMessageBox(win, options);
    }
    return dialog.showMessageBox(options);
  }

  function wireEvents(autoUpdater) {
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.allowPrerelease = false;

    autoUpdater.on('checking-for-update', () => {
      checkInFlight = true;
    });

    autoUpdater.on('update-available', info => {
      const nextVersion = (info && info.version) ? String(info.version) : 'mới';
      if (manualCheckActive) {
        manualCheckActive = false;
        showInfoDialog({
          type: 'info',
          title: `${productName} — Cập nhật phần mềm`,
          message: `Đã tìm thấy phiên bản mới (${nextVersion}).`,
          detail: 'Ứng dụng đang tự động tải bản cập nhật ở chế độ nền và sẽ thông báo ngay khi sẵn sàng cài đặt.',
          buttons: ['Đóng']
        }).catch(() => {});
      }
    });

    autoUpdater.on('update-not-available', () => {
      checkInFlight = false;
      if (manualCheckActive) {
        manualCheckActive = false;
        const currentVer = app && typeof app.getVersion === 'function' ? app.getVersion() : '';
        showInfoDialog({
          type: 'info',
          title: `${productName} — Cập nhật phần mềm`,
          message: 'Bạn đang sử dụng phiên bản mới nhất.',
          detail: currentVer ? `Phiên bản hiện tại: v${currentVer}` : undefined,
          buttons: ['Đóng']
        }).catch(() => {});
      }
    });

    autoUpdater.on('error', error => {
      checkInFlight = false;
      console.warn('[AutoUpdater] Check/download error:', error && error.message ? error.message : error);
      if (manualCheckActive) {
        manualCheckActive = false;
        showInfoDialog({
          type: 'warning',
          title: `${productName} — Không thể kiểm tra cập nhật`,
          message: 'Không thể kết nối tới GitHub Releases để kiểm tra phiên bản mới.',
          detail: String((error && error.message) || error || 'Vui lòng thử lại sau.'),
          buttons: ['Đóng']
        }).catch(() => {});
      }
    });

    autoUpdater.on('update-downloaded', info => {
      checkInFlight = false;
      manualCheckActive = false;
      const nextVersion = (info && info.version) ? String(info.version) : 'mới';
      showInfoDialog({
        type: 'info',
        title: `${productName} — Sẵn sàng cập nhật`,
        message: `Phiên bản mới v${nextVersion} đã được tải xuống hoàn tất.`,
        detail: 'Khởi động lại ứng dụng ngay để áp dụng bản cập nhật, hoặc chọn "Để sau" để tự động cài đặt khi bạn đóng ứng dụng.',
        buttons: ['Khởi động lại & Cập nhật ngay', 'Để sau'],
        defaultId: 0,
        cancelId: 1
      }).then(result => {
        if (result && result.response === 0) {
          setImmediate(() => {
            autoUpdater.quitAndInstall(false, true);
          });
        }
      }).catch(() => {});
    });
  }

  async function checkForUpdates({ manual = false } = {}) {
    if (!app || !app.isPackaged) {
      if (manual) {
        const currentVer = app && typeof app.getVersion === 'function' ? app.getVersion() : 'dev';
        await showInfoDialog({
          type: 'info',
          title: `${productName} — Cập nhật phần mềm`,
          message: 'Tính năng tự động cập nhật chỉ hoạt động trên bản cài đặt (.exe).',
          detail: `Đang chạy ở chế độ phát triển (v${currentVer}).`,
          buttons: ['Đóng']
        });
      }
      return { ok: false, reason: 'not-packaged' };
    }

    const autoUpdater = loadUpdater();
    if (!autoUpdater) {
      return { ok: false, reason: 'updater-unavailable' };
    }

    if (!initialized) {
      initialized = true;
      wireEvents(autoUpdater);
    }

    if (checkInFlight) {
      return { ok: true, status: 'in-progress' };
    }

    manualCheckActive = Boolean(manual);
    checkInFlight = true;
    try {
      await autoUpdater.checkForUpdates();
      return { ok: true, status: 'checked' };
    } catch (error) {
      checkInFlight = false;
      if (!manualCheckActive) {
        console.warn('[AutoUpdater] checkForUpdates failed:', error && error.message ? error.message : error);
      }
      return { ok: false, error: String((error && error.message) || error) };
    }
  }

  function start() {
    if (!app || !app.isPackaged) return;
    const autoUpdater = loadUpdater();
    if (!autoUpdater) return;
    if (!initialized) {
      initialized = true;
      wireEvents(autoUpdater);
    }
    if (!initialTimer) {
      initialTimer = setTimeout(() => {
        initialTimer = null;
        checkForUpdates({ manual: false }).catch(() => {});
      }, initialDelayMs);
      if (typeof initialTimer.unref === 'function') initialTimer.unref();
    }
    if (!periodicTimer) {
      periodicTimer = setInterval(() => {
        checkForUpdates({ manual: false }).catch(() => {});
      }, checkIntervalMs);
      if (typeof periodicTimer.unref === 'function') periodicTimer.unref();
    }
  }

  function stop() {
    if (initialTimer) {
      clearTimeout(initialTimer);
      initialTimer = null;
    }
    if (periodicTimer) {
      clearInterval(periodicTimer);
      periodicTimer = null;
    }
  }

  return {
    start,
    stop,
    checkForUpdates
  };
}

module.exports = {
  DEFAULT_CHECK_INTERVAL_MS,
  DEFAULT_INITIAL_DELAY_MS,
  createDesktopAutoUpdater
};
