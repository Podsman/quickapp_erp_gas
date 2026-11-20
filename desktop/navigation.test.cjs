const assert = require('node:assert/strict');
const test = require('node:test');
const {
  approveAppRedirect,
  isAllowedExternalPurchaseUrl,
  isAllowedAppNavigation,
  validateConfiguredAppUrl
} = require('./navigation.cjs');

const DEPLOYMENT = 'https://script.google.com/macros/s/AbCd_123/exec';
const CONTENT = 'https://script.googleusercontent.com/macros/echo?user_content_key=approved';

test('deployment URL accepts only a Google Apps Script HTTPS web-app URL', () => {
  assert.equal(validateConfiguredAppUrl(DEPLOYMENT), DEPLOYMENT);
  for (const invalid of [
    '',
    'http://script.google.com/macros/s/AbCd_123/exec',
    'https://evil.example/macros/s/AbCd_123/exec',
    'https://script.google.com/macros/s/AbCd_123/dev'
  ]) {
    assert.throws(() => validateConfiguredAppUrl(invalid), /webAppUrl/);
  }
  assert.equal(validateConfiguredAppUrl('https://script.google.com/macros/s/Other/exec'), 'https://script.google.com/macros/s/Other/exec');
});

test('navigation stays on the configured deployment or its pinned Apps Script content response', () => {
  const redirect = approveAppRedirect(CONTENT, DEPLOYMENT, DEPLOYMENT, null);
  assert.equal(redirect.allowed, true);
  assert.equal(redirect.trustedGoogleusercontentUrl, CONTENT);
  assert.equal(isAllowedAppNavigation(CONTENT, DEPLOYMENT, CONTENT), true);
  assert.equal(isAllowedAppNavigation('https://script.googleusercontent.com/macros/echo?user_content_key=other', DEPLOYMENT, CONTENT), false);
  assert.equal(isAllowedAppNavigation('https://script.google.com/macros/s/Other/exec', DEPLOYMENT, CONTENT), false);
  assert.equal(isAllowedAppNavigation('https://example.com/', DEPLOYMENT, CONTENT), false);
});

test('redirects cannot switch to another Apps Script deployment or an external page', () => {
  assert.equal(approveAppRedirect('https://script.google.com/macros/s/Other/exec', DEPLOYMENT, DEPLOYMENT, null).allowed, false);
  assert.equal(approveAppRedirect('https://evil.example/', DEPLOYMENT, DEPLOYMENT, null).allowed, false);
  assert.equal(approveAppRedirect('https://script.googleusercontent.com/macros/echo?user_content_key=other', CONTENT, DEPLOYMENT, CONTENT).allowed, false);
  assert.equal(approveAppRedirect(CONTENT, CONTENT, DEPLOYMENT, CONTENT).allowed, true);
});

test('only the configured license shop can be opened outside the desktop shell', () => {
  assert.equal(isAllowedExternalPurchaseUrl('https://xpods.vn/license-shop.html'), true);
  assert.equal(isAllowedExternalPurchaseUrl('https://xpods.vn/other.html'), false);
  assert.equal(isAllowedExternalPurchaseUrl('https://evil.example/license-shop.html'), false);
});
