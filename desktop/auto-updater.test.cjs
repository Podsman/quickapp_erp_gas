const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const { createDesktopAutoUpdater } = require('./auto-updater.cjs');

test('skips auto-update check when app is not packaged', async () => {
  const dialogs = [];
  const updater = createDesktopAutoUpdater({
    app: { isPackaged: false, getVersion: () => '1.0.0' },
    dialog: {
      showMessageBox: async opts => {
        dialogs.push(opts);
        return { response: 0 };
      }
    },
    getMainWindow: () => null
  });

  const silentResult = await updater.checkForUpdates({ manual: false });
  assert.equal(silentResult.ok, false);
  assert.equal(silentResult.reason, 'not-packaged');
  assert.equal(dialogs.length, 0);

  const manualResult = await updater.checkForUpdates({ manual: true });
  assert.equal(manualResult.ok, false);
  assert.equal(dialogs.length, 1);
  assert.match(dialogs[0].detail, /v1\.0\.0/);
});

test('checks updates and prompts restart when update-downloaded fires', async () => {
  const fakeUpdater = new EventEmitter();
  let checkCalls = 0;
  let quitAndInstallArgs = null;
  fakeUpdater.checkForUpdates = async () => {
    checkCalls += 1;
    fakeUpdater.emit('checking-for-update');
    fakeUpdater.emit('update-downloaded', { version: '1.0.1' });
  };
  fakeUpdater.quitAndInstall = (isSilent, isForceRunAfter) => {
    quitAndInstallArgs = [isSilent, isForceRunAfter];
  };

  const dialogs = [];
  const updater = createDesktopAutoUpdater({
    app: { isPackaged: true, getVersion: () => '1.0.0' },
    dialog: {
      showMessageBox: async opts => {
        dialogs.push(opts);
        return { response: 0 };
      }
    },
    getMainWindow: () => null,
    updaterLoader: () => fakeUpdater
  });

  const res = await updater.checkForUpdates({ manual: false });
  assert.equal(res.ok, true);
  assert.equal(checkCalls, 1);
  assert.equal(fakeUpdater.autoDownload, true);
  assert.equal(fakeUpdater.autoInstallOnAppQuit, true);
  assert.equal(dialogs.length, 1);
  assert.match(dialogs[0].message, /v1\.0\.1/);

  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(quitAndInstallArgs, [false, true]);
});
