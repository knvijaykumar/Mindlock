import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import {
  decryptSecret,
  encryptSecret,
  parseEncryptionKey,
} from '../src/supabase/crypto.js';
import {
  buildGoogleAuthorizationUrl,
  clearOAuthStatesForTests,
  consumeOAuthState,
  createOAuthState,
  getStoredGmailRefreshToken,
  handleGoogleCallback,
} from '../src/supabase/routes/gmailOauth.js';
import { createServer } from '../src/supabase/server.js';

function createMockRes() {
  const headers = {};
  let body = '';
  return {
    statusCode: 200,
    setHeader(k, v) {
      headers[k.toLowerCase()] = v;
    },
    end(chunk) {
      if (chunk) body += chunk.toString();
    },
    getBody() {
      return body;
    },
  };
}

function createMockSupabase() {
  const store = new Map();
  return {
    store,
    from(table) {
      assert.equal(table, 'oauth_tokens');
      return {
        async upsert(row) {
          store.set(row.provider, row);
          return { error: null };
        },
        select() {
          return {
            eq(_col, val) {
              return {
                async maybeSingle() {
                  return { data: store.get(val) || null, error: null };
                },
              };
            },
          };
        },
      };
    },
  };
}

test('AES-256-GCM encryptSecret & decryptSecret round-trip and reject invalid keys/tampering', () => {
  const keyHex = crypto.randomBytes(32).toString('hex');
  const otherKeyHex = crypto.randomBytes(32).toString('hex');
  const secret = '1//0gFakeRefreshTokenForUnitTest';

  const encrypted = encryptSecret(secret, keyHex);
  assert.ok(encrypted.startsWith('aes256gcm$'));
  assert.equal(encrypted.includes(secret), false);
  assert.equal(decryptSecret(encrypted, keyHex), secret);

  assert.throws(() => decryptSecret(encrypted, otherKeyHex));
  assert.throws(() => parseEncryptionKey('too-short'));
  assert.throws(() => decryptSecret(encrypted.slice(0, -2) + 'ff', keyHex));
});

test('GET /admin/gmail/authorize rejects unauthenticated requests with 401', async () => {
  const server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const { port } = server.address();
    const res = await fetch(`http://127.0.0.1:${port}/admin/gmail/authorize`);
    assert.equal(res.status, 401);
  } finally {
    server.close();
  }
});

test('buildGoogleAuthorizationUrl enforces gmail.send scope, offline access, consent, and exact redirect URI', () => {
  const urlStr = buildGoogleAuthorizationUrl({
    clientId: 'test-client-id',
    redirectUri: 'https://mindlock-api-yhk0.onrender.com/auth/google/callback',
    state: 'a'.repeat(64),
  });
  const parsed = new URL(urlStr);

  assert.equal(parsed.origin, 'https://accounts.google.com');
  assert.equal(parsed.searchParams.get('client_id'), 'test-client-id');
  assert.equal(
    parsed.searchParams.get('redirect_uri'),
    'https://mindlock-api-yhk0.onrender.com/auth/google/callback'
  );
  assert.equal(parsed.searchParams.get('scope'), 'https://www.googleapis.com/auth/gmail.send');
  assert.equal(parsed.searchParams.get('access_type'), 'offline');
  assert.equal(parsed.searchParams.get('prompt'), 'consent');
  assert.equal(parsed.searchParams.get('response_type'), 'code');
});

test('CSRF state is single-use and rejects invalid or expired states', () => {
  clearOAuthStatesForTests();
  const now = 1_700_000_000_000;
  const state = createOAuthState('admin-uuid-1', now);

  assert.equal(consumeOAuthState('invalid-short', now), null);
  assert.equal(consumeOAuthState('b'.repeat(64), now), null);
  assert.equal(consumeOAuthState(state, now + 11 * 60 * 1000), null);

  const validState = createOAuthState('admin-uuid-2', now);
  assert.equal(consumeOAuthState(validState, now + 1000)?.adminId, 'admin-uuid-2');
  assert.equal(consumeOAuthState(validState, now + 2000), null);
});

test('handleGoogleCallback persists encrypted refresh token and getStoredGmailRefreshToken decrypts it', async () => {
  clearOAuthStatesForTests();
  const prevId = process.env.GOOGLE_CLIENT_ID;
  const prevSecret = process.env.GOOGLE_CLIENT_SECRET;
  const prevEncKey = process.env.GMAIL_TOKEN_ENCRYPTION_KEY;

  process.env.GOOGLE_CLIENT_ID = 'test-client-id';
  process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret';
  process.env.GMAIL_TOKEN_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');

  try {
    const state = createOAuthState('admin-uuid-3');
    const url = new URL(
      `https://mindlock-api-yhk0.onrender.com/auth/google/callback?code=auth-code-123&state=${state}`
    );
    const req = new http.IncomingMessage(null);
    req.method = 'GET';
    const res = createMockRes();
    const mockDb = createMockSupabase();

    const mockFetch = async () => ({
      ok: true,
      json: async () => ({
        access_token: 'SECRET_ACCESS_TOKEN_SHOULD_NOT_LEAK',
        refresh_token: 'SECRET_REFRESH_TOKEN_SHOULD_NOT_LEAK',
        expires_in: 3599,
      }),
    });

    await handleGoogleCallback(req, res, url, mockFetch, mockDb);

    assert.equal(res.statusCode, 200);
    const html = res.getBody();
    assert.ok(html.includes('Gmail Authorization Complete'));
    assert.equal(html.includes('SECRET_ACCESS_TOKEN_SHOULD_NOT_LEAK'), false);
    assert.equal(html.includes('SECRET_REFRESH_TOKEN_SHOULD_NOT_LEAK'), false);

    const savedRow = mockDb.store.get('gmail');
    assert.ok(savedRow);
    assert.ok(savedRow.encrypted_refresh_token.startsWith('aes256gcm$'));
    assert.equal(
      savedRow.encrypted_refresh_token.includes('SECRET_REFRESH_TOKEN_SHOULD_NOT_LEAK'),
      false
    );

    const decrypted = await getStoredGmailRefreshToken(mockDb);
    assert.equal(decrypted, 'SECRET_REFRESH_TOKEN_SHOULD_NOT_LEAK');
  } finally {
    clearOAuthStatesForTests();
    if (prevId === undefined) delete process.env.GOOGLE_CLIENT_ID;
    else process.env.GOOGLE_CLIENT_ID = prevId;
    if (prevSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
    else process.env.GOOGLE_CLIENT_SECRET = prevSecret;
    if (prevEncKey === undefined) delete process.env.GMAIL_TOKEN_ENCRYPTION_KEY;
    else process.env.GMAIL_TOKEN_ENCRYPTION_KEY = prevEncKey;
  }
});
