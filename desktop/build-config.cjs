const { validateConfiguredAppUrl } = require('./navigation.cjs');

const GOOGLE_DESKTOP_CLIENT_ID_PATTERN = /^[0-9]+-[a-z0-9-]+\.apps\.googleusercontent\.com$/i;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function createDesktopBuildConfig(environment) {
  const webAppUrl = String(environment.XPODS_MINIERP_WEB_APP_URL || '').trim();
  const googleOAuthClientId = String(environment.XPODS_MINIERP_GOOGLE_OAUTH_CLIENT_ID || '').trim();
  const backendOwnerEmail = String(environment.XPODS_MINIERP_BACKEND_OWNER_EMAIL || '').trim().toLowerCase();

  if (!webAppUrl) throw new Error('Thiếu XPODS_MINIERP_WEB_APP_URL trong cấu hình build.');
  if (!googleOAuthClientId) throw new Error('Thiếu XPODS_MINIERP_GOOGLE_OAUTH_CLIENT_ID trong cấu hình build.');
  if (!backendOwnerEmail) throw new Error('Thiếu XPODS_MINIERP_BACKEND_OWNER_EMAIL trong cấu hình build.');

  let normalizedWebAppUrl;
  try {
    normalizedWebAppUrl = validateConfiguredAppUrl(webAppUrl);
  } catch {
    throw new Error('XPODS_MINIERP_WEB_APP_URL phải là URL Google Apps Script dạng /macros/s/.../exec.');
  }
  if (!GOOGLE_DESKTOP_CLIENT_ID_PATTERN.test(googleOAuthClientId)) {
    throw new Error('XPODS_MINIERP_GOOGLE_OAUTH_CLIENT_ID không phải Google OAuth Client ID loại Desktop app hợp lệ.');
  }
  if (!EMAIL_PATTERN.test(backendOwnerEmail)) {
    throw new Error('XPODS_MINIERP_BACKEND_OWNER_EMAIL phải là địa chỉ email hợp lệ.');
  }

  return {
    webAppUrl: normalizedWebAppUrl,
    googleOAuthClientId,
    backendOwnerEmail
  };
}

module.exports = { createDesktopBuildConfig };
