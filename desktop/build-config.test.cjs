const assert = require('node:assert/strict');
const test = require('node:test');
const packageJson = require('../package.json');
const { createDesktopBuildConfig } = require('./build-config.cjs');

test('release config allows zero-config build so customers fill details in Onboarding', () => {
  assert.deepEqual(createDesktopBuildConfig({}), {
    mode: 'cloud',
    defaultApiBaseUrl: ''
  });
});

test('release config accepts valid optional XPODS_MINIERP_CLOUD_API_URL and strips trailing slash', () => {
  assert.deepEqual(createDesktopBuildConfig({
    XPODS_MINIERP_CLOUD_API_URL: 'https://erp-api.example.com/'
  }), {
    mode: 'cloud',
    defaultApiBaseUrl: 'https://erp-api.example.com'
  });
});

test('release config rejects invalid XPODS_MINIERP_CLOUD_API_URL', () => {
  assert.throws(() => createDesktopBuildConfig({
    XPODS_MINIERP_CLOUD_API_URL: 'not-a-valid-url'
  }), /Cloud API Server/);
});

test('Windows installer packages dist-desktop renderer and excludes server directory', () => {
  assert.equal(packageJson.scripts['dist:windows'], 'node scripts/dist_windows.cjs');
  assert.equal(packageJson.build.productName, 'xPods-miniERP');
  assert.equal(packageJson.build.artifactName, '${productName}-Setup-${version}.${ext}');
  assert.ok(packageJson.build.files.includes('dist-desktop/**/*'));
  assert.ok(packageJson.build.files.includes('!server/**'));
  assert.ok(packageJson.build.files.includes('!desktop/app-config.json'));
});
