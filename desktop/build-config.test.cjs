const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const packageJson = require('../package.json');
const { createDesktopBuildConfig } = require('./build-config.cjs');

test('release config allows zero-config build so customers pick from 3 modes in Onboarding', () => {
  assert.deepEqual(createDesktopBuildConfig({}), {
    defaultMode: '',
    defaultApiBaseUrl: '',
    defaultGasWebAppUrl: '',
    defaultGasOAuthClientId: '',
    defaultGasBackendOwnerEmail: ''
  });
});

test('release config accepts valid optional publisher defaults across all 3 modes', () => {
  assert.deepEqual(createDesktopBuildConfig({
    XPODS_MINIERP_DEFAULT_MODE: 'supabase_direct',
    XPODS_MINIERP_CLOUD_API_URL: 'https://erp-api.example.com/',
    XPODS_MINIERP_WEB_APP_URL: 'https://script.google.com/macros/s/Deployment_123/exec',
    XPODS_MINIERP_GOOGLE_OAUTH_CLIENT_ID: '1234567890-abcd.apps.googleusercontent.com',
    XPODS_MINIERP_BACKEND_OWNER_EMAIL: 'Owner@Example.com'
  }), {
    defaultMode: 'supabase_direct',
    defaultApiBaseUrl: 'https://erp-api.example.com',
    defaultGasWebAppUrl: 'https://script.google.com/macros/s/Deployment_123/exec',
    defaultGasOAuthClientId: '1234567890-abcd.apps.googleusercontent.com',
    defaultGasBackendOwnerEmail: 'owner@example.com'
  });
});

test('release config rejects invalid default mode, cloud URL, and GAS URL', () => {
  assert.throws(() => createDesktopBuildConfig({
    XPODS_MINIERP_DEFAULT_MODE: 'unknown_mode'
  }), /XPODS_MINIERP_DEFAULT_MODE/);
  assert.throws(() => createDesktopBuildConfig({
    XPODS_MINIERP_CLOUD_API_URL: 'not-a-valid-url'
  }), /Cloud API Server/);
  assert.throws(() => createDesktopBuildConfig({
    XPODS_MINIERP_WEB_APP_URL: 'https://example.com/exec'
  }), /XPODS_MINIERP_WEB_APP_URL/);
});

test('Windows installer packages dist-desktop renderer and unpacks embedded server and *.gs for worker_threads', () => {
  assert.equal(packageJson.scripts['dist:windows'], 'node scripts/dist_windows.cjs');
  assert.equal(packageJson.build.productName, 'Annam Gourmet Distribution System');
  assert.equal(packageJson.build.artifactName, 'ANNAM-GOURMET-DISTRIBUTION-SYSTEM-Setup-${version}.${ext}');
  assert.equal(packageJson.build.win.icon, 'desktop/assets/app-icon.ico');
  assert.equal(packageJson.build.nsis.shortcutName, 'Annam Gourmet Distribution System');
  assert.equal(packageJson.build.nsis.include, 'desktop/installer.nsh');
  assert.equal(packageJson.build.nsis.installerHeader, 'desktop/assets/installer-header.bmp');
  assert.equal(packageJson.build.nsis.installerSidebar, 'desktop/assets/installer-sidebar.bmp');
  const nsh = fs.readFileSync(path.join(__dirname, 'installer.nsh'), 'utf8');
  assert.match(nsh, /ManifestDPIAware\s+true/);
  assert.match(nsh, /SetFont\s+"Segoe UI"\s+9/);
  assert.match(nsh, /MUI_HEADERIMAGE_BITMAP_STRETCH\s+"FitControl"/);
  assert.match(nsh, /MUI_WELCOMEFINISHPAGE_BITMAP_STRETCH\s+"FitControl"/);
  assert.doesNotMatch(nsh, /AspectFitHeight/);
  assert.ok(packageJson.build.files.includes('dist-desktop/**/*'));
  assert.ok(packageJson.build.files.includes('server/**/*'));
  assert.ok(packageJson.build.files.includes('*.gs'));
  assert.ok(packageJson.build.files.includes('!desktop/app-config.json'));
  assert.ok(packageJson.build.asarUnpack.includes('server/**/*'));
  assert.ok(packageJson.build.asarUnpack.includes('*.gs'));
  assert.ok(packageJson.build.asarUnpack.includes('desktop/assets/app-icon.ico'));
});
