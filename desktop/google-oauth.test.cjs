const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const test = require('node:test');
const {
  authorizeGoogleAccount,
  createAuthorizationUrl,
  createPkcePair,
  createTenantSpreadsheet,
  parseIdToken
} = require('./google-oauth.cjs');

const CLIENT_ID = '123456789-test.apps.googleusercontent.com';
const OWNER_EMAIL = 'backend@example.com';
const TENANT_EMAIL = 'owner@example.com';

function response(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() { return body; }
  };
}

function idToken(claims = {}) {
  const payload = {
    email: TENANT_EMAIL,
    email_verified: true,
    sub: 'google-subject-123',
    exp: Math.floor(Date.now() / 1000) + 3600,
    ...claims
  };
  return `header.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.signature`;
}

test('OAuth authorization uses random state and an S256 PKCE challenge', () => {
  const first = createPkcePair();
  const second = createPkcePair();
  assert.notEqual(first.verifier, second.verifier);
  assert.equal(
    first.challenge,
    crypto.createHash('sha256').update(first.verifier).digest('base64url')
  );

  const url = new URL(createAuthorizationUrl({
    clientId: CLIENT_ID,
    redirectUri: 'http://127.0.0.1:12345/oauth2callback',
    state: 'random-state',
    challenge: first.challenge
  }));
  assert.equal(url.searchParams.get('response_type'), 'code');
  assert.equal(url.searchParams.get('state'), 'random-state');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('code_challenge'), first.challenge);
  assert.match(url.searchParams.get('scope'), /drive\.file/);
  assert.doesNotMatch(url.searchParams.get('scope'), /drive\.$/);
});

test('Google identity parsing rejects unverified and expired accounts', () => {
  assert.deepEqual(parseIdToken(idToken()), {
    email: TENANT_EMAIL,
    subject: 'google-subject-123'
  });
  assert.throws(() => parseIdToken(idToken({ email_verified: false })), /not verified/);
  assert.throws(() => parseIdToken(idToken({ exp: 1 })), /expired/);
  assert.throws(() => parseIdToken('not-a-token'), /valid identity token/);
});

test('tenant sheet creation marks the file and grants editor access only to the backend owner', async () => {
  const calls = [];
  const result = await createTenantSpreadsheet({
    accessToken: 'short-lived-access-token',
    email: TENANT_EMAIL,
    subject: 'google-subject-123',
    backendOwnerEmail: OWNER_EMAIL,
    async onCreated(id) { calls.push({ type: 'persist-pending-id', id }); },
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), options });
      if (String(url).includes('/permissions?fields=')) return response({ permissions: [] });
      if (String(url).endsWith('/permissions?sendNotificationEmail=true&fields=id')) {
        return response({ id: 'permission-1' });
      }
      if (String(url).includes('/drive/v3/files?')) return response({ files: [] });
      if (String(url).startsWith('https://sheets.googleapis.com/')) {
        return response({ spreadsheetId: 'spreadsheet-created-1234567890' });
      }
      return response({ id: 'spreadsheet-created-1234567890' });
    }
  });

  assert.deepEqual(result, { spreadsheetId: 'spreadsheet-created-1234567890' });
  const permissionCall = calls.find(call =>
    call.options && call.options.method === 'POST' &&
    String(call.url).includes('/permissions?sendNotificationEmail')
  );
  assert.deepEqual(JSON.parse(permissionCall.options.body), {
    type: 'user',
    role: 'writer',
    emailAddress: OWNER_EMAIL
  });
  assert.ok(calls.some(call =>
    call.options && call.options.method === 'PATCH' &&
    JSON.parse(call.options.body).appProperties.quickappTenantSubject === 'google-subject-123'
  ));
});

test('spreadsheet retries reuse the pending file and do not duplicate backend access', async () => {
  let createCount = 0;
  let grantCount = 0;
  const result = await createTenantSpreadsheet({
    accessToken: 'short-lived-access-token',
    email: TENANT_EMAIL,
    subject: 'google-subject-123',
    backendOwnerEmail: OWNER_EMAIL,
    pendingFileId: 'existing-spreadsheet-1234567890',
    fetchImpl: async (url, options) => {
      if (String(url).startsWith('https://sheets.googleapis.com/')) createCount++;
      if (options.method === 'POST') grantCount++;
      if (String(url).includes('/permissions?fields=')) {
        return response({ permissions: [{ emailAddress: OWNER_EMAIL, role: 'writer' }] });
      }
      return response({});
    }
  });
  assert.equal(result.spreadsheetId, 'existing-spreadsheet-1234567890');
  assert.equal(createCount, 0);
  assert.equal(grantCount, 0);
});

test('desktop OAuth rejects state mismatch and exchanges a valid loopback code with PKCE', async () => {
  const auth = await authorizeGoogleAccount({
    clientId: CLIENT_ID,
    timeoutMs: 2000,
    openExternal: async authorizationUrl => {
      const url = new URL(authorizationUrl);
      const redirectUri = url.searchParams.get('redirect_uri');
      setTimeout(() => {
        fetch(`${redirectUri}?state=${encodeURIComponent(url.searchParams.get('state'))}&code=authorization-code`)
          .catch(() => {});
      }, 10);
    },
    fetchImpl: async (url, options) => {
      assert.equal(url, 'https://oauth2.googleapis.com/token');
      const body = new URLSearchParams(options.body);
      assert.equal(body.get('client_id'), CLIENT_ID);
      assert.equal(body.get('code'), 'authorization-code');
      assert.ok(body.get('code_verifier'));
      return response({
        access_token: 'access-token',
        id_token: idToken(),
        expires_in: 3600
      });
    }
  });
  assert.equal(auth.email, TENANT_EMAIL);
  assert.equal(auth.subject, 'google-subject-123');
  assert.equal(auth.accessToken, 'access-token');
});

test('desktop OAuth rejects a callback with a mismatched state', async () => {
  await assert.rejects(authorizeGoogleAccount({
    clientId: CLIENT_ID,
    timeoutMs: 2000,
    openExternal: async authorizationUrl => {
      const url = new URL(authorizationUrl);
      const redirectUri = url.searchParams.get('redirect_uri');
      setTimeout(() => {
        fetch(`${redirectUri}?state=wrong&code=authorization-code`).catch(() => {});
      }, 10);
    },
    fetchImpl: async () => response({})
  }), /state did not match/);
});
