const LICENSE_SHOP_URL = 'https://xpods.vn/license-shop.html';

function validateConfiguredAppUrl(configured) {
  let url;
  try {
    url = new URL(String(configured || '').trim());
  } catch {
    throw new Error('Set webAppUrl to the deployed Google Apps Script /exec URL.');
  }
  if (url.protocol !== 'https:' ||
      url.hostname !== 'script.google.com' ||
      !/^\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(url.pathname)) {
    throw new Error('Set webAppUrl to the deployed Google Apps Script /exec URL.');
  }
  return url.toString();
}

function isConfiguredAppPage(rawUrl, configuredAppUrl) {
  try {
    const url = new URL(rawUrl);
    const expected = new URL(configuredAppUrl);
    return url.protocol === 'https:' &&
      url.origin === expected.origin &&
      url.pathname === expected.pathname;
  } catch {
    return false;
  }
}

function isAllowedAppNavigation(rawUrl, configuredAppUrl, trustedGoogleusercontentUrl) {
  return isConfiguredAppPage(rawUrl, configuredAppUrl) ||
    (!!trustedGoogleusercontentUrl && rawUrl === trustedGoogleusercontentUrl);
}

function isAllowedExternalPurchaseUrl(rawUrl) {
  return rawUrl === LICENSE_SHOP_URL;
}

function approveAppRedirect(targetUrl, currentUrl, configuredAppUrl, trustedGoogleusercontentUrl) {
  if (isConfiguredAppPage(targetUrl, configuredAppUrl)) {
    return { allowed: true, trustedGoogleusercontentUrl };
  }
  let target;
  try {
    target = new URL(targetUrl);
  } catch {
    return { allowed: false, trustedGoogleusercontentUrl };
  }
  if (target.protocol !== 'https:' ||
      target.hostname !== 'script.googleusercontent.com' ||
      !target.pathname.startsWith('/macros/')) {
    return { allowed: false, trustedGoogleusercontentUrl };
  }
  if (isConfiguredAppPage(currentUrl, configuredAppUrl) || targetUrl === trustedGoogleusercontentUrl) {
    return { allowed: true, trustedGoogleusercontentUrl: targetUrl };
  }
  return { allowed: false, trustedGoogleusercontentUrl };
}

module.exports = {
  approveAppRedirect,
  isAllowedExternalPurchaseUrl,
  isAllowedAppNavigation,
  isConfiguredAppPage,
  validateConfiguredAppUrl
};
