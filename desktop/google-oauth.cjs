const crypto = require('node:crypto');
const http = require('node:http');

const GOOGLE_AUTHORIZATION_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GOOGLE_SHEETS_ENDPOINT = 'https://sheets.googleapis.com/v4/spreadsheets';
const GOOGLE_DRIVE_ENDPOINT = 'https://www.googleapis.com/drive/v3/files';
const GOOGLE_SCOPES = 'openid email https://www.googleapis.com/auth/drive.file';

function createPkcePair() {
  const verifier = crypto.randomBytes(48).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

function parseIdToken(idToken) {
  const parts = String(idToken || '').split('.');
  if (parts.length !== 3) throw new Error('Google did not return a valid identity token.');
  try {
    const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    if (typeof claims.email !== 'string' || typeof claims.sub !== 'string' ||
        claims.email_verified !== true || !Number.isFinite(Number(claims.exp)) ||
        Number(claims.exp) * 1000 <= Date.now()) {
      throw new Error('Google account email is not verified or the identity token has expired.');
    }
    return {
      email: claims.email.trim().toLowerCase(),
      subject: claims.sub
    };
  } catch (error) {
    if (error.message && error.message.startsWith('Google account')) throw error;
    throw new Error('Google returned an invalid identity token.');
  }
}

function createAuthorizationUrl({ clientId, redirectUri, state, challenge }) {
  const url = new URL(GOOGLE_AUTHORIZATION_ENDPOINT);
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: GOOGLE_SCOPES,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    access_type: 'online',
    prompt: 'select_account consent'
  }).toString();
  return url.toString();
}

function listenForAuthorizationCode(server, state, timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve(value);
    };
    const timer = setTimeout(() => {
      finish(new Error('Google sign-in timed out. Please try again.'));
    }, timeoutMs);

    server.on('request', (request, response) => {
      const callback = new URL(request.url, 'http://127.0.0.1');
      if (callback.pathname !== '/oauth2callback') {
        response.writeHead(404);
        response.end('Not found');
        return;
      }
      if (callback.searchParams.get('state') !== state) {
        response.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        response.end('Google sign-in state did not match. Close this window and try again.');
        finish(new Error('Google sign-in state did not match. Please try again.'));
        return;
      }
      const oauthError = callback.searchParams.get('error');
      if (oauthError) {
        response.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        response.end('Google sign-in was not completed. You can close this window.');
        finish(new Error('Google sign-in was not completed.'));
        return;
      }
      const code = callback.searchParams.get('code');
      if (!code) {
        response.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        response.end('Google did not return an authorization code.');
        finish(new Error('Google did not return an authorization code.'));
        return;
      }
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      response.end('<!doctype html><title>Annam Gourmet Distribution System</title><p>Google sign-in complete. Return to Annam Gourmet Distribution System.</p>');
      finish(null, code);
    });
  });
}

async function requestJson(fetchImpl, url, options, action) {
  let response;
  try {
    response = await fetchImpl(url, options);
  } catch (error) {
    throw new Error(`${action} failed because Google could not be reached.`);
  }
  let body;
  try {
    body = await response.json();
  } catch (error) {
    throw new Error(`${action} returned an invalid response from Google.`);
  }
  if (!response.ok) {
    const detail = body && body.error && body.error.message;
    throw new Error(`${action} failed${detail ? `: ${detail}` : '.'}`);
  }
  return body;
}

async function authorizeGoogleAccount({ clientId, openExternal, fetchImpl = fetch, timeoutMs = 180000 }) {
  if (!/^[0-9]+-[a-z0-9-]+\.apps\.googleusercontent\.com$/i.test(String(clientId || ''))) {
    throw new Error('Configure a valid Google Desktop OAuth client ID before using onboarding.');
  }
  const state = crypto.randomBytes(32).toString('base64url');
  const pkce = createPkcePair();
  const server = http.createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  const redirectUri = `http://127.0.0.1:${address.port}/oauth2callback`;
  try {
    const codePromise = listenForAuthorizationCode(server, state, timeoutMs);
    await openExternal(createAuthorizationUrl({
      clientId,
      redirectUri,
      state,
      challenge: pkce.challenge
    }));
    const code = await codePromise;
    const token = await requestJson(fetchImpl, GOOGLE_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        code,
        code_verifier: pkce.verifier,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code'
      })
    }, 'Google authorization');
    if (!token.access_token || !token.id_token) {
      throw new Error('Google did not grant the required Drive authorization.');
    }
    const identity = parseIdToken(token.id_token);
    return {
      accessToken: token.access_token,
      expiresAt: Date.now() + Math.max(0, Number(token.expires_in) || 0) * 1000,
      idToken: token.id_token,
      email: identity.email,
      subject: identity.subject
    };
  } finally {
    server.close();
  }
}

async function createTenantSpreadsheet({
  accessToken,
  email,
  subject,
  backendOwnerEmail,
  pendingFileId,
  onCreated,
  fetchImpl = fetch
}) {
  const ownerEmail = String(backendOwnerEmail || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ownerEmail)) {
    throw new Error('Configure the xPods-miniERP backend owner email before creating a company database.');
  }
  const headers = { Authorization: `Bearer ${accessToken}` };
  let spreadsheetId = pendingFileId;
  if (!spreadsheetId) {
    const query = `trashed = false and appProperties has { key='quickappTenantSubject' and value='${String(subject).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}' }`;
    const existing = await requestJson(fetchImpl,
      `${GOOGLE_DRIVE_ENDPOINT}?${new URLSearchParams({
        q: query,
        fields: 'files(id,mimeType,owners(emailAddress))',
        pageSize: '10'
      })}`,
      { method: 'GET', headers },
      'xPods-miniERP Sheet recovery search');
    const candidates = Array.isArray(existing.files)
      ? existing.files.filter(file =>
        file.mimeType === 'application/vnd.google-apps.spreadsheet' &&
        Array.isArray(file.owners) &&
        file.owners.some(owner => String(owner.emailAddress || '').trim().toLowerCase() === email)
      )
      : [];
    if (candidates.length > 1) {
      throw new Error('More than one unfinished xPods-miniERP spreadsheet was found. Contact support before retrying.');
    }
    if (candidates.length === 1) spreadsheetId = String(candidates[0].id || '');
  }
  if (!spreadsheetId) {
    const created = await requestJson(fetchImpl, GOOGLE_SHEETS_ENDPOINT, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        properties: { title: `xPods-miniERP - ${email}` }
      })
    }, 'Google Sheet creation');
    spreadsheetId = String(created.spreadsheetId || '');
    if (!spreadsheetId) throw new Error('Google created a spreadsheet without returning its ID.');
  }
  if (typeof onCreated === 'function') await onCreated(spreadsheetId);

  await requestJson(fetchImpl,
    `${GOOGLE_DRIVE_ENDPOINT}/${encodeURIComponent(spreadsheetId)}?fields=id%2CappProperties`,
    {
      method: 'PATCH',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        appProperties: {
          quickappTenantSubject: subject,
          quickappProvisioningVersion: '1'
        }
      })
    },
    'Google Sheet recovery marker');

  const permissions = await requestJson(fetchImpl,
    `${GOOGLE_DRIVE_ENDPOINT}/${encodeURIComponent(spreadsheetId)}/permissions?fields=permissions%28emailAddress%2Crole%29`,
    { method: 'GET', headers },
    'Google Sheet permission check');
  const alreadyShared = Array.isArray(permissions.permissions) &&
    permissions.permissions.some(permission =>
      String(permission.emailAddress || '').trim().toLowerCase() === ownerEmail &&
      ['writer', 'owner'].includes(String(permission.role || '').toLowerCase())
    );
  if (!alreadyShared) {
    await requestJson(fetchImpl,
      `${GOOGLE_DRIVE_ENDPOINT}/${encodeURIComponent(spreadsheetId)}/permissions?sendNotificationEmail=true&fields=id`,
      {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'user', role: 'writer', emailAddress: ownerEmail })
      },
      'xPods-miniERP backend access grant');
  }
  return { spreadsheetId };
}

module.exports = {
  authorizeGoogleAccount,
  createAuthorizationUrl,
  createPkcePair,
  createTenantSpreadsheet,
  parseIdToken,
  requestJson
};
