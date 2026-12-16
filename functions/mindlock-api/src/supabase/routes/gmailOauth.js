import crypto from 'node:crypto';
import { getSupabaseAdminClient } from '../../lib/supabase.js';
import { decryptSecret, encryptSecret, parseEncryptionKey } from '../crypto.js';
import { requireOrganiser } from '../middleware/requireOrganiser.js';

const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';
const DEFAULT_REDIRECT_URI = 'https://mindlock-api-yhk0.onrender.com/auth/google/callback';
const STATE_TTL_MS = 10 * 60 * 1000;
const OAUTH_PROVIDER = 'gmail';

const oauthStates = new Map();

export function clearOAuthStatesForTests() {
  oauthStates.clear();
}

export function getGoogleOAuthConfig() {
  const clientId = (process.env.GOOGLE_CLIENT_ID || process.env.GMAIL_CLIENT_ID || '').trim();
  const clientSecret = (
    process.env.GOOGLE_CLIENT_SECRET ||
    process.env.GMAIL_CLIENT_SECRET ||
    ''
  ).trim();
  const redirectUri = (process.env.GOOGLE_REDIRECT_URI || DEFAULT_REDIRECT_URI).trim();
  const encryptionKey = (process.env.GMAIL_TOKEN_ENCRYPTION_KEY || '').trim();

  return { clientId, clientSecret, redirectUri, encryptionKey };
}

export function createOAuthState(adminId, now = Date.now()) {
  const state = crypto.randomBytes(32).toString('hex');
  oauthStates.set(state, {
    adminId,
    expiresAt: now + STATE_TTL_MS,
  });
  return state;
}

export function consumeOAuthState(state, now = Date.now()) {
  if (typeof state !== 'string' || state.length < 32) {
    return null;
  }
  const entry = oauthStates.get(state);
  if (!entry) {
    return null;
  }
  oauthStates.delete(state);
  if (entry.expiresAt <= now) {
    return null;
  }
  return entry;
}

export function buildGoogleAuthorizationUrl({ clientId, redirectUri, state }) {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: GMAIL_SEND_SCOPE,
    access_type: 'offline',
    prompt: 'consent',
    state,
  });
  return `${GOOGLE_AUTH_ENDPOINT}?${params.toString()}`;
}

export async function getStoredGmailRefreshToken(supabaseOverride = null) {
  const { encryptionKey } = getGoogleOAuthConfig();
  parseEncryptionKey(encryptionKey);

  const supabase = supabaseOverride || getSupabaseAdminClient();
  const { data, error } = await supabase
    .from('oauth_tokens')
    .select('encrypted_refresh_token')
    .eq('provider', OAUTH_PROVIDER)
    .maybeSingle();

  if (error) {
    throw new Error('Unable to load persisted Gmail authorization');
  }
  if (!data?.encrypted_refresh_token) {
    return null;
  }

  return decryptSecret(data.encrypted_refresh_token, encryptionKey);
}

function sendHtml(res, statusCode, title, message) {
  const safeTitle = title.replace(/[<>&"]/g, '');
  const safeMessage = message.replace(/[<>&"]/g, '');
  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${safeTitle}</title></head>
<body style="font-family:system-ui,sans-serif;background:#05060b;color:#f4f4f5;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;">
  <div style="max-width:460px;padding:28px;border:1px solid rgba(255,255,255,0.12);border-radius:16px;background:#0b0e17;">
    <h1 style="margin:0 0 10px;font-size:18px;">${safeTitle}</h1>
    <p style="margin:0;font-size:14px;color:#a1a1aa;line-height:1.5;">${safeMessage}</p>
  </div>
</body>
</html>`;
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Content-Length', Buffer.byteLength(html));
  res.end(html);
}

export async function handleGmailAuthorize(req, res, { sendJson }) {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const organiser = await requireOrganiser(req, res, { sendJson });
  if (!organiser) return;

  const { clientId, clientSecret, redirectUri, encryptionKey } = getGoogleOAuthConfig();
  if (!clientId || !clientSecret) {
    sendJson(res, 500, { error: 'Google OAuth client configuration is missing' });
    return;
  }

  try {
    parseEncryptionKey(encryptionKey);
  } catch {
    sendJson(res, 500, { error: 'Gmail token encryption key is missing or invalid' });
    return;
  }

  const state = createOAuthState(organiser.adminId);
  const authorizationUrl = buildGoogleAuthorizationUrl({
    clientId,
    redirectUri,
    state,
  });

  sendJson(res, 200, {
    authorizationUrl,
    redirectUri,
    scope: GMAIL_SEND_SCOPE,
  });
}

export async function handleGoogleCallback(
  req,
  res,
  url,
  fetchImpl = fetch,
  supabaseOverride = null
) {
  if (req.method !== 'GET') {
    sendHtml(res, 405, 'Method Not Allowed', 'Only GET requests are supported.');
    return;
  }

  const oauthError = url.searchParams.get('error');
  if (oauthError) {
    sendHtml(res, 400, 'Authorization Cancelled', 'Google authorization was denied or cancelled.');
    return;
  }

  const code = url.searchParams.get('code')?.trim() || '';
  const state = url.searchParams.get('state')?.trim() || '';

  const stateEntry = consumeOAuthState(state);
  if (!stateEntry) {
    sendHtml(res, 400, 'Invalid State', 'OAuth state is missing, invalid, or expired. Please retry.');
    return;
  }

  if (!code) {
    sendHtml(res, 400, 'Missing Code', 'Authorization code was not provided.');
    return;
  }

  const { clientId, clientSecret, redirectUri, encryptionKey } = getGoogleOAuthConfig();
  if (!clientId || !clientSecret) {
    sendHtml(res, 500, 'Configuration Error', 'Google OAuth server configuration is incomplete.');
    return;
  }

  try {
    parseEncryptionKey(encryptionKey);
  } catch {
    sendHtml(res, 500, 'Configuration Error', 'Server token encryption key is missing or invalid.');
    return;
  }

  try {
    const tokenRes = await fetchImpl(GOOGLE_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }).toString(),
    });

    const tokenData = await tokenRes.json().catch(() => null);
    if (!tokenRes.ok || !tokenData || typeof tokenData.access_token !== 'string') {
      sendHtml(res, 502, 'Token Exchange Failed', 'Unable to exchange authorization code with Google.');
      return;
    }

    const hasRefreshToken =
      typeof tokenData.refresh_token === 'string' && tokenData.refresh_token.length > 0;

    if (hasRefreshToken) {
      const encrypted = encryptSecret(tokenData.refresh_token, encryptionKey);
      const supabase = supabaseOverride || getSupabaseAdminClient();
      const { error: upsertErr } = await supabase
        .from('oauth_tokens')
        .upsert(
          {
            provider: OAUTH_PROVIDER,
            encrypted_refresh_token: encrypted,
            updated_by: stateEntry.adminId,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'provider' }
        );

      if (upsertErr) {
        console.error('[gmail-oauth] Failed to persist encrypted refresh token:', upsertErr.message);
        sendHtml(res, 500, 'Persistence Error', 'Unable to persist encrypted Gmail authorization.');
        return;
      }
    }

    console.log(
      `[gmail-oauth] Authorization completed for adminId=${stateEntry.adminId} (refreshTokenPersisted=${hasRefreshToken})`
    );

    sendHtml(
      res,
      200,
      'Gmail Authorization Complete',
      hasRefreshToken
        ? 'Authorization succeeded and the encrypted refresh token was persisted securely. You may close this window.'
        : 'Authorization succeeded, but Google did not return a new refresh token. Revoke prior app access in your Google Account and retry if needed.'
    );
  } catch {
    sendHtml(res, 502, 'Token Exchange Error', 'A network error occurred while contacting Google.');
  }
}
