const QUICKAPP_TENANT_REGISTRY_PROPERTY_ = 'QUICKAPP_TENANT_REGISTRY_SPREADSHEET_ID';
const QUICKAPP_TENANT_MODE_PROPERTY_ = 'QUICKAPP_TENANT_MODE';
const QUICKAPP_GOOGLE_OAUTH_CLIENT_PROPERTY_ = 'QUICKAPP_GOOGLE_OAUTH_CLIENT_ID';
const QUICKAPP_TENANTS_SHEET_ = 'Tenants';
const QUICKAPP_TENANT_HEADERS_ = [
  'TenantId', 'TenantEmail', 'GoogleSubject', 'SpreadsheetId',
  'State', 'SchemaVersion', 'CreatedAt', 'UpdatedAt', 'LastError'
];
const QUICKAPP_TENANT_SCHEMA_VERSION_ = '1';
const QUICKAPP_TENANT_CONTEXT_PREFIX_ = 'QUICKAPP_TENANT_CONTEXT_';
const QUICKAPP_TENANT_CONTEXT_TTL_SECONDS_ = 21600;
var QUICKAPP_TENANT_BOOTSTRAP_SPREADSHEET_CONTEXT_ = null;

function quickappTenantModeEnabled_() {
  return PropertiesService.getScriptProperties().getProperty(QUICKAPP_TENANT_MODE_PROPERTY_) === 'true';
}

function quickappTenantNormalizeEmail_(email) {
  var value = String(email || '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? value : '';
}

function quickappTenantRegistrySpreadsheet_() {
  var properties = PropertiesService.getScriptProperties();
  var registryId = String(properties.getProperty(QUICKAPP_TENANT_REGISTRY_PROPERTY_) || '').trim();
  if (registryId) return SpreadsheetApp.openById(registryId);

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    registryId = String(properties.getProperty(QUICKAPP_TENANT_REGISTRY_PROPERTY_) || '').trim();
    if (registryId) return SpreadsheetApp.openById(registryId);

    var registry = SpreadsheetApp.create('xPods-miniERP Tenant Registry');
    var sheets = registry.getSheets();
    var tenants = sheets.length ? sheets[0] : registry.insertSheet(QUICKAPP_TENANTS_SHEET_);
    tenants.setName(QUICKAPP_TENANTS_SHEET_);
    tenants.getRange(1, 1, 1, QUICKAPP_TENANT_HEADERS_.length).setValues([QUICKAPP_TENANT_HEADERS_]);
    tenants.setFrozenRows(1);
    if (typeof tenants.protect === 'function') {
      tenants.protect().setDescription('Private xPods-miniERP tenant registry');
    }

    var activations = registry.getSheetByName('App_Activations');
    if (!activations) activations = registry.insertSheet('App_Activations');
    if (activations.getLastRow() === 0) {
      activations.getRange(1, 1, 1, QUICKAPP_ACTIVATION_HEADERS_.length)
        .setValues([QUICKAPP_ACTIVATION_HEADERS_]);
      activations.setFrozenRows(1);
    }
    if (typeof activations.protect === 'function') {
      activations.protect().setDescription('Private xPods-miniERP activation records');
    }

    properties.setProperty(QUICKAPP_TENANT_REGISTRY_PROPERTY_, registry.getId());
    return registry;
  } finally {
    lock.releaseLock();
  }
}

function initializeQuickappTenantRegistry_() {
  var registry = quickappTenantRegistrySpreadsheet_();
  return {
    success: true,
    spreadsheetId: registry.getId(),
    message: 'Tenant registry is ready. Set the OAuth client ID and enable tenant mode before rollout.'
  };
}

function configureQuickappTenantProvisioning_(oauthClientId) {
  var clientId = String(oauthClientId || '').trim();
  if (!/^[0-9]+-[a-z0-9-]+\.apps\.googleusercontent\.com$/i.test(clientId)) {
    throw new Error('INVALID_OAUTH_CLIENT: Google Desktop OAuth client ID is invalid.');
  }
  quickappTenantRegistrySpreadsheet_();
  PropertiesService.getScriptProperties().setProperty(QUICKAPP_GOOGLE_OAUTH_CLIENT_PROPERTY_, clientId);
  return { success: true, message: 'Google OAuth client configured.' };
}

function enableQuickappTenantMode_() {
  if (!String(PropertiesService.getScriptProperties()
    .getProperty(QUICKAPP_GOOGLE_OAUTH_CLIENT_PROPERTY_) || '').trim()) {
    throw new Error('OAUTH_NOT_CONFIGURED: Set QUICKAPP_GOOGLE_OAUTH_CLIENT_ID before enabling tenant mode.');
  }
  quickappTenantRegistrySpreadsheet_();
  PropertiesService.getScriptProperties().setProperty(QUICKAPP_TENANT_MODE_PROPERTY_, 'true');
  return { success: true, message: 'Tenant-scoped database mode is enabled.' };
}

function quickappTenantAssertDeploymentOwner_() {
  var activeEmail = '';
  var effectiveEmail = '';
  try {
    activeEmail = quickappTenantNormalizeEmail_(Session.getActiveUser().getEmail());
    effectiveEmail = quickappTenantNormalizeEmail_(Session.getEffectiveUser().getEmail());
  } catch (error) {}
  if (!activeEmail || !effectiveEmail || activeEmail !== effectiveEmail) {
    throw new Error('DEPLOYMENT_OWNER_REQUIRED: Run tenant setup from the deployment owner account in Apps Script.');
  }
}

function setupQuickappTenantOnboarding() {
  quickappTenantAssertDeploymentOwner_();
  return initializeQuickappTenantRegistry_();
}

function enableQuickappTenantMode() {
  quickappTenantAssertDeploymentOwner_();
  return enableQuickappTenantMode_();
}

function getQuickappTenantModeStatus() {
  return quickappTenantModeEnabled_();
}

function quickappTenantRegistrySheet_() {
  var sheet = quickappTenantRegistrySpreadsheet_().getSheetByName(QUICKAPP_TENANTS_SHEET_);
  if (!sheet) throw new Error('TENANT_REGISTRY_MISSING: Tenant registry sheet is missing.');
  var headers = sheet.getRange(1, 1, 1, QUICKAPP_TENANT_HEADERS_.length).getValues()[0];
  if (QUICKAPP_TENANT_HEADERS_.some(function(header, index) {
    return String(headers[index] || '').trim() !== header;
  })) {
    throw new Error('TENANT_REGISTRY_SCHEMA: Tenant registry schema is invalid.');
  }
  return sheet;
}

function quickappTenantEntryFromRow_(row, rowNumber) {
  return {
    tenantId: String(row[0] || ''),
    email: String(row[1] || ''),
    googleSubject: String(row[2] || ''),
    spreadsheetId: String(row[3] || ''),
    state: String(row[4] || ''),
    schemaVersion: String(row[5] || ''),
    createdAt: row[6],
    updatedAt: row[7],
    lastError: String(row[8] || ''),
    rowNumber: rowNumber
  };
}

function quickappTenantFindEntry_(email, googleSubject, tenantId) {
  var sheet = quickappTenantRegistrySheet_();
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return null;
  var rows = sheet.getRange(2, 1, lastRow - 1, QUICKAPP_TENANT_HEADERS_.length).getValues();
  var normalizedEmail = quickappTenantNormalizeEmail_(email);
  for (var index = 0; index < rows.length; index++) {
    var row = rows[index];
    if ((tenantId && String(row[0] || '') === tenantId) ||
        (googleSubject && String(row[2] || '') === googleSubject) ||
        (normalizedEmail && quickappTenantNormalizeEmail_(row[1]) === normalizedEmail)) {
      return quickappTenantEntryFromRow_(row, index + 2);
    }
  }
  return null;
}

function quickappTenantUpdateEntry_(entry, state, errorMessage) {
  var sheet = quickappTenantRegistrySheet_();
  sheet.getRange(entry.rowNumber, 5, 1, 5).setValues([[
    state,
    QUICKAPP_TENANT_SCHEMA_VERSION_,
    sheet.getRange(entry.rowNumber, 7).getValue() || new Date(),
    new Date(),
    String(errorMessage || '').slice(0, 500)
  ]]);
  entry.state = state;
  entry.schemaVersion = QUICKAPP_TENANT_SCHEMA_VERSION_;
  return entry;
}

function quickappTenantValidateGoogleIdentity_(idToken) {
  var token = String(idToken || '').trim();
  if (token.length < 100 || token.length > 10000) {
    throw new Error('GOOGLE_AUTH_REQUIRED: Google authorization is required.');
  }
  var clientId = String(PropertiesService.getScriptProperties()
    .getProperty(QUICKAPP_GOOGLE_OAUTH_CLIENT_PROPERTY_) || '').trim();
  if (!clientId) throw new Error('OAUTH_NOT_CONFIGURED: Google OAuth client is not configured.');

  var response = UrlFetchApp.fetch(
    'https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(token),
    { muteHttpExceptions: true }
  );
  if (response.getResponseCode() !== 200) {
    throw new Error('GOOGLE_AUTH_INVALID: Google identity could not be verified.');
  }
  var claims;
  try {
    claims = JSON.parse(response.getContentText());
  } catch (error) {
    throw new Error('GOOGLE_AUTH_INVALID: Google identity response is invalid.');
  }
  var expiry = Number(claims.exp || 0) * 1000;
  var email = quickappTenantNormalizeEmail_(claims.email);
  var issuer = String(claims.iss || '');
  if (claims.aud !== clientId || (issuer !== 'https://accounts.google.com' && issuer !== 'accounts.google.com') ||
      !claims.email_verified || !email || !String(claims.sub || '') ||
      !Number.isFinite(expiry) || expiry <= Date.now()) {
    throw new Error('GOOGLE_AUTH_INVALID: Google identity is expired or does not match the authorized account.');
  }
  return { email: email, subject: String(claims.sub) };
}

function quickappTenantValidateSpreadsheet_(spreadsheetId, identity) {
  var id = String(spreadsheetId || '').trim();
  if (!/^[a-zA-Z0-9_-]{20,}$/.test(id)) {
    throw new Error('INVALID_SPREADSHEET: New spreadsheet ID is invalid.');
  }
  var file = DriveApp.getFileById(id);
  var owner = file.getOwner();
  var ownerEmail = owner && quickappTenantNormalizeEmail_(owner.getEmail());
  var backendEmail = quickappTenantNormalizeEmail_(Session.getEffectiveUser().getEmail());
  if (!backendEmail || ownerEmail !== identity.email) {
    throw new Error('SPREADSHEET_OWNER_MISMATCH: The spreadsheet must be owned by the verified Google account.');
  }
  var backendHasEditAccess = String(ownerEmail || '') === backendEmail ||
    file.getEditors().some(function(editor) {
      return quickappTenantNormalizeEmail_(editor.getEmail()) === backendEmail;
    });
  if (!backendHasEditAccess) {
    throw new Error('BACKEND_ACCESS_REQUIRED: Share the new spreadsheet with the xPods-miniERP backend account as an editor.');
  }
  return id;
}

function quickappTenantSpreadsheetById_(tenantId, allowInitializing) {
  var entry = quickappTenantFindEntry_('', '', String(tenantId || ''));
  if (!entry || (entry.state !== 'ready' && !(allowInitializing && entry.state === 'initializing'))) {
    throw new Error('TENANT_NOT_READY: Company database is not initialized or available.');
  }
  return SpreadsheetApp.openById(entry.spreadsheetId);
}

function quickappTenantSpreadsheetForEmail_(email) {
  var normalizedEmail = quickappTenantNormalizeEmail_(email);
  if (!normalizedEmail) throw new Error('TENANT_EMAIL_REQUIRED: Enter the verified company Google email.');
  var entry = quickappTenantFindEntry_(normalizedEmail, '', '');
  if (!entry || entry.state !== 'ready') {
    throw new Error('TENANT_NOT_READY: No ready ERP database is registered for this company email.');
  }
  return { entry: entry, spreadsheet: SpreadsheetApp.openById(entry.spreadsheetId) };
}

function quickappTenantContextCacheKey_() {
  var activeKey = '';
  try {
    activeKey = String(Session.getTemporaryActiveUserKey() || '');
  } catch (error) {}
  if (!activeKey) throw new Error('TENANT_CONTEXT_UNAVAILABLE: Reopen the app and sign in again.');
  return QUICKAPP_TENANT_CONTEXT_PREFIX_ + purchaseHash_(activeKey);
}

function quickappTenantBindSessionToActiveUser_(token) {
  var cache = CacheService.getScriptCache();
  var session = JSON.parse(cache.get(purchaseSessionCacheKey_(token)) || 'null');
  if (!session || !session.tenantId) return;
  var contextKey = quickappTenantContextCacheKey_();
  var activeToken = cache.get(contextKey);
  if (activeToken && activeToken !== token) {
    var activeSession = JSON.parse(cache.get(purchaseSessionCacheKey_(activeToken)) || 'null');
    if (activeSession && activeSession.tenantId !== session.tenantId) {
      throw new Error('TENANT_SESSION_CONFLICT: Sign out of the current company before switching databases.');
    }
  }
  cache.put(contextKey, token, QUICKAPP_TENANT_CONTEXT_TTL_SECONDS_);
}

function quickappTenantAssertLoginTenant_(tenantId) {
  var cache = CacheService.getScriptCache();
  var contextKey = quickappTenantContextCacheKey_();
  var activeToken = cache.get(contextKey);
  if (!activeToken) return;
  var activeSession = JSON.parse(cache.get(purchaseSessionCacheKey_(activeToken)) || 'null');
  if (!activeSession || !activeSession.tenantId) {
    cache.remove(contextKey);
    return;
  }
  if (activeSession.tenantId !== String(tenantId || '')) {
    throw new Error('TENANT_SESSION_CONFLICT: Sign out of the current company before switching databases.');
  }
}

function quickappTenantCurrentSession_() {
  var cache = CacheService.getScriptCache();
  var key = quickappTenantContextCacheKey_();
  var token = cache.get(key);
  if (!token) throw new Error('TENANT_SESSION_REQUIRED: Sign in to the company database again.');
  var session = JSON.parse(cache.get(purchaseSessionCacheKey_(token)) || 'null');
  if (!session || !session.username || !session.tenantId) {
    cache.remove(key);
    throw new Error('TENANT_SESSION_REQUIRED: Sign in to the company database again.');
  }
  return session;
}

function quickappTenantSpreadsheetForCurrentSession_() {
  if (QUICKAPP_TENANT_BOOTSTRAP_SPREADSHEET_CONTEXT_) {
    return QUICKAPP_TENANT_BOOTSTRAP_SPREADSHEET_CONTEXT_;
  }
  var session = quickappTenantCurrentSession_();
  return quickappTenantSpreadsheetById_(session.tenantId, false);
}

function quickappTenantPreflight_(idToken) {
  var identity = quickappTenantValidateGoogleIdentity_(idToken);
  var entry = quickappTenantFindEntry_(identity.email, identity.subject, '');
  if (!entry) {
    return { success: true, registered: false, email: identity.email };
  }
  if (entry.googleSubject !== identity.subject || entry.email !== identity.email) {
    throw new Error('TENANT_IDENTITY_MISMATCH: This Google account does not match the registered tenant owner.');
  }
  return {
    success: true,
    registered: true,
    tenantId: entry.tenantId,
    email: entry.email,
    state: entry.state
  };
}

function quickappTenantInitializeWorkbook_(entry, spreadsheet) {
  var users = spreadsheet.getSheetByName(USERS_SHEET_NAME) || spreadsheet.insertSheet(USERS_SHEET_NAME);
  var headers = typeof EMPLOYEE_COLUMNS !== 'undefined' ? EMPLOYEE_COLUMNS : [];
  if (!headers.length) throw new Error('ERP_SCHEMA_UNAVAILABLE: Employee schema is unavailable.');
  if (!users.getLastRow()) {
    users.getRange(1, 1, 1, headers.length).setValues([headers]);
    users.setFrozenRows(1);
  } else {
    var currentHeaders = users.getRange(1, 1, 1, headers.length).getValues()[0];
    if (String(currentHeaders[0] || '').trim() !== 'Username' ||
        String(currentHeaders[1] || '').trim() !== 'Password') {
      throw new Error('ERP_SCHEMA_MISMATCH: The Users sheet has an unexpected schema.');
    }
    if (users.getLastColumn() < headers.length) {
      users.getRange(1, 1, 1, headers.length).setValues([headers]);
    }
  }

  var passwordChangeColumn = userAccessPasswordChangeColumn_(users, true);
  var initialAccounts = [
    { username: 'admin', password: 'admin', role: 'admin', store: 'ALL' }
  ];
  var userRows = users.getLastRow() > 1
    ? users.getRange(2, 1, users.getLastRow() - 1, users.getLastColumn()).getValues()
    : [];
  initialAccounts.forEach(function(account) {
    var existingIndex = userRows.findIndex(function(row) {
      return String(row[0] || '').trim().toLowerCase() === account.username;
    });
    if (existingIndex >= 0) {
      if (userAccessVerifyPassword_(userRows[existingIndex][1], account.password).valid) {
        users.getRange(existingIndex + 2, passwordChangeColumn + 1).setValue(true);
      }
      return;
    }

    var row = Array(Math.max(headers.length, users.getLastColumn())).fill('');
    row[0] = account.username;
    row[1] = userAccessNewPasswordHash_(account.password);
    row[2] = account.role;
    row[3] = new Date();
    row[4] = account.store;
    row[5] = account.username === 'admin' ? entry.email : '';
    row[6] = account.username;
    row[7] = account.username;
    row[13] = 'Đang làm việc';
    row[14] = 'Đang sử dụng';
    row[36] = account.store;
    row[passwordChangeColumn] = true;
    users.getRange(users.getLastRow() + 1, 1, 1, row.length).setValues([row]);
    userRows.push(row);
  });

  if (!userRows.some(function(row) {
    return String(row[0] || '').trim().toLowerCase() === 'admin';
  })) {
    throw new Error('INITIAL_ADMIN_MISSING: The default administrator could not be initialized.');
  }

  var bootstrapToken = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  var session = {
    username: 'admin',
    deviceId: '',
    tenantId: entry.tenantId,
    issuedAt: Date.now(),
    bootstrap: true
  };
  CacheService.getScriptCache().put(
    purchaseSessionCacheKey_(bootstrapToken),
    JSON.stringify(session),
    QUICKAPP_TENANT_CONTEXT_TTL_SECONDS_
  );

  QUICKAPP_TENANT_BOOTSTRAP_SPREADSHEET_CONTEXT_ = spreadsheet;
  try {
    var result = setupErpMasterSheets(bootstrapToken);
    if (!result || result.success !== true) {
      throw new Error((result && result.message) || 'ERP_SCHEMA_SETUP_FAILED: ERP database setup did not complete.');
    }
    var configuredStores = [];
    try {
      configuredStores = purchaseKnownWarehouses_();
    } catch (error) {
      Logger.log('Unable to assign a default branch to the users account: ' + String(error && error.message || error));
    }
    var usersAccountStore = configuredStores.length ? configuredStores[0] : 'PENDING';
    var currentRows = users.getLastRow() > 1
      ? users.getRange(2, 1, users.getLastRow() - 1, users.getLastColumn()).getValues()
      : [];
    var usersAccount = currentRows.findIndex(function(row) {
      return String(row[0] || '').trim().toLowerCase() === 'users';
    });
    if (usersAccount >= 0) {
      if (userAccessVerifyPassword_(currentRows[usersAccount][1], '123456').valid) {
        users.getRange(usersAccount + 2, passwordChangeColumn + 1).setValue(true);
      }
    } else {
      var userRow = Array(Math.max(headers.length, users.getLastColumn())).fill('');
      userRow[0] = 'users';
      userRow[1] = userAccessNewPasswordHash_('123456');
      userRow[2] = 'staff';
      userRow[3] = new Date();
      userRow[4] = usersAccountStore;
      userRow[6] = 'users';
      userRow[7] = 'users';
      userRow[13] = 'Đang làm việc';
      userRow[14] = 'Đang sử dụng';
      userRow[36] = usersAccountStore;
      userRow[passwordChangeColumn] = true;
      users.getRange(users.getLastRow() + 1, 1, 1, userRow.length).setValues([userRow]);
    }
  } finally {
    QUICKAPP_TENANT_BOOTSTRAP_SPREADSHEET_CONTEXT_ = null;
    CacheService.getScriptCache().remove(purchaseSessionCacheKey_(bootstrapToken));
  }
}

function quickappTenantProvision_(payload) {
  var identity = quickappTenantValidateGoogleIdentity_(payload && payload.idToken);
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  var entry;
  try {
    var registry = quickappTenantRegistrySheet_();
    entry = quickappTenantFindEntry_(identity.email, identity.subject, '');
    if (entry && (entry.email !== identity.email || entry.googleSubject !== identity.subject)) {
      throw new Error('TENANT_IDENTITY_MISMATCH: This Google account does not match the registered tenant owner.');
    }
    if (entry && entry.state === 'ready') {
      return { success: true, alreadyConfigured: true, tenantId: entry.tenantId, email: entry.email };
    }
    if (entry && entry.state === 'initializing' && !entry.lastError &&
        entry.updatedAt instanceof Date && Date.now() - entry.updatedAt.getTime() < 10 * 60 * 1000) {
      return {
        success: false,
        code: 'PROVISIONING_IN_PROGRESS',
        tenantId: entry.tenantId,
        state: entry.state,
        message: 'Database setup is already running. Wait a few minutes, then retry.'
      };
    }

    var spreadsheetId;
    if (entry && entry.state === 'initializing') {
      spreadsheetId = entry.spreadsheetId;
    } else {
      spreadsheetId = quickappTenantValidateSpreadsheet_(payload && payload.spreadsheetId, identity);
      var tenantId = Utilities.getUuid().replace(/-/g, '');
      var now = new Date();
      registry.appendRow([
        tenantId, identity.email, identity.subject, spreadsheetId, 'initializing',
        QUICKAPP_TENANT_SCHEMA_VERSION_, now, now, ''
      ]);
      entry = quickappTenantFindEntry_('', '', tenantId);
    }

    quickappTenantValidateSpreadsheet_(spreadsheetId, identity);
    quickappTenantUpdateEntry_(entry, 'initializing', '');
  } finally {
    lock.releaseLock();
  }

  try {
    var spreadsheet = SpreadsheetApp.openById(spreadsheetId);
    quickappTenantInitializeWorkbook_(
      entry,
      spreadsheet
    );
    quickappTenantUpdateEntry_(entry, 'ready', '');
    return {
      success: true,
      tenantId: entry.tenantId,
      email: entry.email,
      defaultCredentials: [
        { username: 'admin', password: 'admin' },
        { username: 'users', password: '123456' }
      ]
    };
  } catch (error) {
    quickappTenantUpdateEntry_(entry, 'initializing', String(error && error.message || error));
    return {
      success: false,
      tenantId: entry.tenantId,
      state: 'initializing',
      message: String(error && error.message || 'ERP_SCHEMA_SETUP_FAILED: Database setup failed.')
    };
  }
}

function preflightQuickappTenant(idToken) {
  return quickappTenantPreflight_(idToken);
}

function provisionQuickappTenant(idToken, spreadsheetId, adminUsername, adminPassword) {
  return quickappTenantProvision_({
    idToken: idToken,
    spreadsheetId: spreadsheetId,
    adminUsername: adminUsername,
    adminPassword: adminPassword
  });
}

function doPost(event) {
  var response;
  try {
    var body = event && event.postData && event.postData.contents;
    var payload = body ? JSON.parse(body) : {};
    if (payload.action === 'preflightTenant') {
      response = quickappTenantPreflight_(payload.idToken);
    } else if (payload.action === 'provisionTenant') {
      response = quickappTenantProvision_(payload);
    } else {
      response = { success: false, code: 'INVALID_ACTION', message: 'Unsupported onboarding action.' };
    }
  } catch (error) {
    response = {
      success: false,
      code: String(error && error.message || error).split(':')[0],
      message: String(error && error.message || 'Tenant onboarding failed.')
    };
  }
  return ContentService.createTextOutput(JSON.stringify(response))
    .setMimeType(ContentService.MimeType.JSON);
}
