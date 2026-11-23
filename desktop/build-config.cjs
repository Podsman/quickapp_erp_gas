const { validateCloudApiUrl } = require('./cloud-config.cjs');

function createDesktopBuildConfig(environment = {}) {
  const rawApiUrl = String(environment.XPODS_MINIERP_CLOUD_API_URL || '').trim();
  const defaultApiBaseUrl = rawApiUrl ? validateCloudApiUrl(rawApiUrl) : '';

  return {
    mode: 'cloud',
    defaultApiBaseUrl
  };
}

module.exports = { createDesktopBuildConfig };
