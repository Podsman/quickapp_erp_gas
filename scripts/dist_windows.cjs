const fs = require('node:fs/promises');
const path = require('node:path');
const { build, Platform } = require('electron-builder');
const { createDesktopBuildConfig } = require('../desktop/build-config.cjs');
const { buildDesktop } = require('./build_desktop.cjs');

const projectDir = path.join(__dirname, '..');
const generatedConfigPath = path.join(projectDir, 'desktop', '.generated-app-config.json');
const pkg = require(path.join(projectDir, 'package.json'));
const PRODUCT_NAME = (pkg && pkg.build && pkg.build.productName) || 'Annam Gourmet Distribution System';
const PRODUCT_EXE = `${PRODUCT_NAME}.exe`;

/**
 * Fail fast if an existing unpacked binary is still locked by a running app,
 * and clean up any leftover temporary folder from an aborted electron-builder run.
 */
async function assertUnpackedNotLocked(effectiveOutputDir) {
  const unpackedDir = path.join(effectiveOutputDir, 'win-unpacked');
  const candidateExes = [PRODUCT_EXE, 'xPods-miniERP.exe'];

  for (const exeName of candidateExes) {
    const exePath = path.join(unpackedDir, exeName);
    let handle;
    try {
      handle = await fs.open(exePath, 'r+');
    } catch (error) {
      if (error && ['EBUSY', 'EPERM', 'EACCES'].includes(error.code)) {
        throw new Error(
          `${exeName} đang chạy và khóa thư mục build. Hãy đóng ứng dụng trước khi chạy npm run dist:windows.`
        );
      }
      if (!error || error.code !== 'ENOENT') {
        throw error;
      }
    } finally {
      if (handle) {
        await handle.close();
      }
    }
  }

  const tmpUnpackedDir = path.join(effectiveOutputDir, 'win-unpacked.tmp');
  await fs.rm(tmpUnpackedDir, { recursive: true, force: true });
}

/**
 * Verify critical Electron/Chromium runtime and unpacked backend files exist and are non-empty.
 */
async function verifyUnpackedRuntime(effectiveOutputDir) {
  const unpackedDir = path.join(effectiveOutputDir, 'win-unpacked');
  const requiredFiles = [
    PRODUCT_EXE,
    'icudtl.dat',
    'resources.pak',
    'v8_context_snapshot.bin',
    'resources/app.asar',
    'resources/app-config.json',
    'resources/app.asar.unpacked/server/runtime/gas-worker.cjs',
    'resources/app.asar.unpacked/desktop/assets/app-icon.ico'
  ];

  for (const relPath of requiredFiles) {
    const fullPath = path.join(unpackedDir, ...relPath.split('/'));
    let stats;
    try {
      stats = await fs.stat(fullPath);
    } catch (error) {
      throw new Error(`Thiếu tệp runtime bắt buộc sau khi build: ${relPath} (${fullPath})`);
    }
    if (!stats.isFile() || stats.size <= 0) {
      throw new Error(`Tệp runtime không hợp lệ hoặc rỗng (0 byte): ${relPath} (${fullPath})`);
    }
  }
}

async function run() {
  const useDir = process.argv.includes('--dir');
  const outArg = process.argv.find(arg => arg.startsWith('--out='));
  const publishArg = process.argv.find(arg => arg.startsWith('--publish='));
  const publishPolicy = publishArg ? publishArg.slice('--publish='.length) : 'never';
  const outputDir = outArg ? outArg.slice('--out='.length) : undefined;
  const effectiveOutputDir = outputDir
    ? path.resolve(projectDir, outputDir)
    : path.join(projectDir, 'release');

  if (publishPolicy !== 'never' && !process.env.GH_TOKEN) {
    throw new Error(
      'Thiếu biến môi trường GH_TOKEN để đăng bản phát hành lên GitHub Releases. Hãy chạy: $env:GH_TOKEN="ghp_..." rồi chạy lại npm run release:windows.'
    );
  }

  await assertUnpackedNotLocked(effectiveOutputDir);

  await buildDesktop();
  let repoAppConfig = {};
  try {
    repoAppConfig = JSON.parse(await fs.readFile(path.join(projectDir, 'desktop', 'app-config.json'), 'utf8')) || {};
  } catch {
    repoAppConfig = {};
  }
  const mergedEnv = {
    ...process.env,
    ...(process.env.XPODS_MINIERP_DEFAULT_MODE ? {} : (repoAppConfig.defaultMode ? { XPODS_MINIERP_DEFAULT_MODE: repoAppConfig.defaultMode } : {})),
    ...(process.env.XPODS_MINIERP_CLOUD_API_URL ? {} : (repoAppConfig.defaultApiBaseUrl ? { XPODS_MINIERP_CLOUD_API_URL: repoAppConfig.defaultApiBaseUrl } : {})),
    ...(process.env.XPODS_MINIERP_WEB_APP_URL ? {} : (repoAppConfig.defaultGasWebAppUrl ? { XPODS_MINIERP_WEB_APP_URL: repoAppConfig.defaultGasWebAppUrl } : {})),
    ...(process.env.XPODS_MINIERP_GOOGLE_OAUTH_CLIENT_ID ? {} : (repoAppConfig.defaultGasOAuthClientId ? { XPODS_MINIERP_GOOGLE_OAUTH_CLIENT_ID: repoAppConfig.defaultGasOAuthClientId } : {})),
    ...(process.env.XPODS_MINIERP_BACKEND_OWNER_EMAIL ? {} : (repoAppConfig.defaultGasBackendOwnerEmail ? { XPODS_MINIERP_BACKEND_OWNER_EMAIL: repoAppConfig.defaultGasBackendOwnerEmail } : {}))
  };
  const config = createDesktopBuildConfig(mergedEnv);
  if (!config.defaultMode && config.defaultGasWebAppUrl) {
    config.defaultMode = 'google_sheets';
  }
  await fs.writeFile(generatedConfigPath, JSON.stringify(config, null, 2) + '\n', {
    encoding: 'utf8',
    flag: 'wx'
  });

  try {
    await build({
      projectDir,
      publish: publishPolicy,
      targets: Platform.WINDOWS.createTarget(useDir ? 'dir' : 'nsis'),
      ...(outputDir ? { config: { directories: { output: outputDir } } } : {})
    });
  } finally {
    await fs.rm(generatedConfigPath, { force: true });
  }

  await verifyUnpackedRuntime(effectiveOutputDir);
}

run().catch(error => {
  console.error(error.message || error);
  process.exitCode = 1;
});
