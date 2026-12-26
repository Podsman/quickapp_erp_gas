const assert = require('node:assert/strict');
const test = require('node:test');
const {
  approveAppRedirect,
  isAllowedDesktopAppUrl,
  isAllowedExternalPurchaseUrl,
  isAllowedGasSubframeRedirect,
  isAllowedAppNavigation,
  validateConfiguredAppUrl
} = require('./navigation.cjs');

const DEPLOYMENT = 'https://script.google.com/macros/s/AbCd_123/exec';
const CONTENT = 'https://script.googleusercontent.com/macros/echo?user_content_key=approved';

test('desktop app origin allows bundled app://xpods-minierp pages and rejects external pages', () => {
  assert.equal(isAllowedDesktopAppUrl('app://xpods-minierp/index.html'), true);
  assert.equal(isAllowedDesktopAppUrl('app://xpods-minierp/onboarding.html'), true);
  assert.equal(isAllowedDesktopAppUrl('app://other-origin/index.html'), false);
  assert.equal(isAllowedDesktopAppUrl('https://evil.example/'), false);

  assert.equal(isAllowedAppNavigation('app://xpods-minierp/onboarding.html', '', null), true);
  assert.equal(approveAppRedirect('app://xpods-minierp/index.html', 'app://xpods-minierp/onboarding.html', '', null).allowed, true);
  assert.equal(approveAppRedirect('https://evil.example/', 'app://xpods-minierp/index.html', '', null).allowed, false);
});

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
});

test('navigation stays on configured deployment or pinned content response', () => {
  const redirect = approveAppRedirect(CONTENT, DEPLOYMENT, DEPLOYMENT, null);
  assert.equal(redirect.allowed, true);
  assert.equal(isAllowedAppNavigation(CONTENT, DEPLOYMENT, CONTENT), true);
  assert.equal(isAllowedAppNavigation('https://example.com/', DEPLOYMENT, CONTENT), false);
});

test('only the configured license shop can be opened outside the desktop shell', () => {
  assert.equal(isAllowedExternalPurchaseUrl('https://xpods.vn/license-shop.html'), true);
  assert.equal(isAllowedExternalPurchaseUrl('https://xpods.vn/other.html'), false);
  assert.equal(isAllowedExternalPurchaseUrl('https://evil.example/license-shop.html'), false);
});

test('GAS sandbox subframe redirects are allowed only for script.google.com and googleusercontent.com', () => {
  assert.equal(isAllowedGasSubframeRedirect('https://n-abc123-0lu-script.googleusercontent.com/userCodeAppPanel'), true);
  assert.equal(isAllowedGasSubframeRedirect('https://script.googleusercontent.com/macros/echo?user_content_key=1'), true);
  assert.equal(isAllowedGasSubframeRedirect('https://script.google.com/macros/s/AbCd_123/exec'), true);
  assert.equal(isAllowedGasSubframeRedirect('http://script.google.com/macros/s/AbCd_123/exec'), false);
  assert.equal(isAllowedGasSubframeRedirect('https://evil.example/userCodeAppPanel'), false);
});
