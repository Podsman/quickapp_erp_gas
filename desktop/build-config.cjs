const { CONNECTION_MODES, validateCloudApiUrl } = require('./cloud-config.cjs');
const { validateConfiguredAppUrl } = require('./navigation.cjs');

const GOOGLE_DESKTOP_CLIENT_ID_PATTERN = /^[0-9]+-[a-z0-9-]+\.apps\.googleusercontent\.com$/i;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function createDesktopBuildConfig(environment = {}) {
  const defaultMode = String(environment.XPODS_MINIERP_DEFAULT_MODE || '').trim();
  if (defaultMode && !CONNECTION_MODES.includes(defaultMode)) {
    throw new Error(`XPODS_MINIERP_DEFAULT_MODE phải là một trong: ${CONNECTION_MODES.join(', ')}.`);
  }

  const rawApiUrl = String(environment.XPODS_MINIERP_CLOUD_API_URL || '').trim();
  const defaultApiBaseUrl = rawApiUrl ? validateCloudApiUrl(rawApiUrl) : '';

  const rawGasUrl = String(environment.XPODS_MINIERP_WEB_APP_URL || '').trim();
  let defaultGasWebAppUrl = '';
  if (rawGasUrl) {
    try {
      defaultGasWebAppUrl = validateConfiguredAppUrl(rawGasUrl);
    } catch {
      throw new Error('XPODS_MINIERP_WEB_APP_URL phải là URL Google Apps Script dạng /macros/s/.../exec.');
    }
  }

  const defaultGasOAuthClientId = String(environment.XPODS_MINIERP_GOOGLE_OAUTH_CLIENT_ID || '').trim();
  if (defaultGasOAuthClientId && !GOOGLE_DESKTOP_CLIENT_ID_PATTERN.test(defaultGasOAuthClientId)) {
    throw new Error('XPODS_MINIERP_GOOGLE_OAUTH_CLIENT_ID không phải Google OAuth Client ID loại Desktop app hợp lệ.');
  }

  const defaultGasBackendOwnerEmail = String(environment.XPODS_MINIERP_BACKEND_OWNER_EMAIL || '').trim().toLowerCase();
  if (defaultGasBackendOwnerEmail && !EMAIL_PATTERN.test(defaultGasBackendOwnerEmail)) {
    throw new Error('XPODS_MINIERP_BACKEND_OWNER_EMAIL phải là địa chỉ email hợp lệ.');
  }

  return {
    defaultMode,
    defaultApiBaseUrl,
    defaultGasWebAppUrl,
    defaultGasOAuthClientId,
    defaultGasBackendOwnerEmail
  };
}

module.exports = { createDesktopBuildConfig };
