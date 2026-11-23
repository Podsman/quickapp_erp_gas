const assert = require('node:assert/strict');
const test = require('node:test');
const packageJson = require('../package.json');
const { createDesktopBuildConfig } = require('./build-config.cjs');

const validEnvironment = {
  XPODS_MINIERP_WEB_APP_URL: 'https://script.google.com/macros/s/Deployment_123/exec',
  XPODS_MINIERP_GOOGLE_OAUTH_CLIENT_ID: '1234567890-abcd.apps.googleusercontent.com',
  XPODS_MINIERP_BACKEND_OWNER_EMAIL: 'Owner@Example.com'
};

test('release config accepts valid publisher settings and normalizes the owner email', () => {
  assert.deepEqual(createDesktopBuildConfig(validEnvironment), {
    webAppUrl: validEnvironment.XPODS_MINIERP_WEB_APP_URL,
    googleOAuthClientId: validEnvironment.XPODS_MINIERP_GOOGLE_OAUTH_CLIENT_ID,
    backendOwnerEmail: 'owner@example.com'
  });
});

test('release config refuses to produce an installer when required publisher settings are missing', () => {
  for (const key of Object.keys(validEnvironment)) {
    const environment = { ...validEnvironment };
    delete environment[key];
    assert.throws(() => createDesktopBuildConfig(environment), /Thiếu XPODS_MINIERP_/);
  }
});

test('release config rejects invalid deployment URLs, OAuth client IDs, and owner emails', () => {
  assert.throws(() => createDesktopBuildConfig({
    ...validEnvironment,
    XPODS_MINIERP_WEB_APP_URL: 'https://example.com'
  }), /XPODS_MINIERP_WEB_APP_URL phải là URL/);
  assert.throws(() => createDesktopBuildConfig({
    ...validEnvironment,
    XPODS_MINIERP_GOOGLE_OAUTH_CLIENT_ID: 'not-a-client-id'
  }), /GOOGLE_OAUTH_CLIENT_ID không phải/);
  assert.throws(() => createDesktopBuildConfig({
    ...validEnvironment,
    XPODS_MINIERP_BACKEND_OWNER_EMAIL: 'not-an-email'
  }), /BACKEND_OWNER_EMAIL phải là/);
});

test('Windows installer injects the generated config and uses the xPods-miniERP product name', () => {
  assert.equal(packageJson.scripts['dist:windows'], 'node scripts/dist_windows.cjs');
  assert.equal(packageJson.build.productName, 'xPods-miniERP');
  assert.equal(packageJson.build.artifactName, '${productName}-Setup-${version}.${ext}');
  assert.deepEqual(packageJson.build.extraResources, [{
    from: 'desktop/.generated-app-config.json',
    to: 'app-config.json'
  }]);
  assert.ok(packageJson.build.files.includes('!desktop/app-config.json'));
});
