import { getSupabaseAdminClient } from '../../lib/supabase.js';
import {
  generateSessionToken,
  hashSessionToken,
  verifyAccessCode,
} from '../crypto.js';

const SESSION_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours; network outages never auto-lock.
const MAX_TEAM_CODE_LENGTH = 64;
const MAX_ACCESS_CODE_LENGTH = 128;

// In-memory rate limiting (per IP and per teamCode).
// Limitation: resets on server restart and is not shared across multiple server instances.
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const TEAM_RATE_LIMIT_MAX = 10;
const IP_RATE_LIMIT_MAX = 250; // Supports 120+ teams behind a shared campus NAT IP.
const rateLimitBuckets = new Map();

export function resetLoginRateLimiter() {
  rateLimitBuckets.clear();
}

export function checkRateLimitBucket(
  key,
  maxAttempts,
  now = Date.now(),
  windowMs = RATE_LIMIT_WINDOW_MS
) {
  const entry = rateLimitBuckets.get(key);

  if (!entry || now - entry.windowStart >= windowMs) {
    rateLimitBuckets.set(key, { windowStart: now, count: 1 });
    return { allowed: true, retryAfterSeconds: 0 };
  }

  if (entry.count >= maxAttempts) {
    const remainingMs = Math.max(1000, windowMs - (now - entry.windowStart));
    return { allowed: false, retryAfterSeconds: Math.ceil(remainingMs / 1000) };
  }

  entry.count += 1;
  return { allowed: true, retryAfterSeconds: 0 };
}

export function evaluateLoginRateLimit({ ipAddress, teamCode, now = Date.now() }) {
  const ipKey = `ip:${ipAddress || 'unknown'}`;
  const teamKey = `team:${teamCode.toUpperCase()}`;

  const ipCheck = checkRateLimitBucket(ipKey, IP_RATE_LIMIT_MAX, now);
  if (!ipCheck.allowed) {
    return ipCheck;
  }

  const teamCheck = checkRateLimitBucket(teamKey, TEAM_RATE_LIMIT_MAX, now);
  if (!teamCheck.allowed) {
    return teamCheck;
  }

  return { allowed: true, retryAfterSeconds: 0 };
}

function extractBearerToken(req) {
  const authHeader = req.headers['authorization'];
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }
  return '';
}

export function getClientIp(req) {
  // Only trust X-Forwarded-For when explicitly running behind a trusted reverse proxy.
  if (process.env.TRUST_PROXY === 'true') {
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.trim()) {
      const parts = forwarded
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean);
      if (parts.length > 0) {
        return parts[0];
      }
    }
  }
  return req.socket?.remoteAddress || null;
}

async function logAuthEvent(supabase, { teamId, eventType, description, ipAddress, userAgent }) {
  try {
    await supabase.from('session_logs').insert({
      team_id: teamId,
      event_type: eventType,
      description,
      ip_address: ipAddress,
      user_agent: userAgent,
    });
  } catch {
    // Do not break auth flow if audit logging fails.
  }
}

export async function handleLogin(req, res, { readJsonBody, sendJson }) {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const ipAddress = getClientIp(req);
  const userAgent =
    typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'].slice(0, 512) : null;

  const body = await readJsonBody(req);
  const teamCode = typeof body?.teamCode === 'string' ? body.teamCode.trim() : '';
  const accessCode = typeof body?.accessCode === 'string' ? body.accessCode : '';

  if (
    !teamCode ||
    !accessCode ||
    teamCode.length > MAX_TEAM_CODE_LENGTH ||
    accessCode.length > MAX_ACCESS_CODE_LENGTH
  ) {
    sendJson(res, 400, { error: 'Valid teamCode and accessCode are required' });
    return;
  }

  const rateLimit = evaluateLoginRateLimit({ ipAddress, teamCode });
  if (!rateLimit.allowed) {
    res.setHeader('Retry-After', String(rateLimit.retryAfterSeconds));
    sendJson(res, 429, { error: 'Too many login attempts. Please wait and try again.' });
    return;
  }

  const supabase = getSupabaseAdminClient();

  const { data: team, error: teamError } = await supabase
    .from('teams')
    .select('id, team_code, team_name, access_code_hash, status')
    .eq('team_code', teamCode)
    .maybeSingle();

  if (teamError) {
    sendJson(res, 500, { error: 'Internal server error' });
    return;
  }

  if (!team || !team.access_code_hash) {
    await logAuthEvent(supabase, {
      teamId: team ? team.id : null,
      eventType: 'login_failed',
      description: team
        ? 'Failed login: credentials not assigned'
        : 'Failed login: unknown team code',
      ipAddress,
      userAgent,
    });
    sendJson(res, 401, { error: 'Invalid Team ID or Access Code' });
    return;
  }

  if (!(await verifyAccessCode(accessCode, team.access_code_hash))) {
    await logAuthEvent(supabase, {
      teamId: team.id,
      eventType: 'login_failed',
      description: 'Failed login: invalid access code',
      ipAddress,
      userAgent,
    });
    sendJson(res, 401, { error: 'Invalid Team ID or Access Code' });
    return;
  }

  if (team.status !== 'registered' && team.status !== 'active') {
    await logAuthEvent(supabase, {
      teamId: team.id,
      eventType: 'login_blocked',
      description: `Login blocked: team status is ${team.status}`,
      ipAddress,
      userAgent,
    });
    sendJson(res, 403, { error: 'Team is not eligible to log in' });
    return;
  }

  const sessionToken = generateSessionToken();
  const sessionTokenHash = hashSessionToken(sessionToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();

  const { data: rpcResult, error: rpcError } = await supabase.rpc(
    'create_team_session_atomic',
    {
      p_team_id: team.id,
      p_session_token_hash: sessionTokenHash,
      p_expires_at: expiresAt,
      p_ip_address: ipAddress,
      p_user_agent: userAgent,
    }
  );

  if (rpcError) {
    if (rpcError.code === '23505') {
      sendJson(res, 409, { error: 'Team already has an active session' });
      return;
    }
    sendJson(res, 500, { error: 'Internal server error' });
    return;
  }

  if (!rpcResult || rpcResult.ok !== true) {
    const code = rpcResult?.code;
    if (code === 'ACTIVE_SESSION_EXISTS') {
      sendJson(res, 409, { error: 'Team already has an active session' });
      return;
    }
    if (code === 'TEAM_NOT_ELIGIBLE') {
      sendJson(res, 403, { error: 'Team is not eligible to log in' });
      return;
    }
    if (code === 'TEAM_NOT_FOUND') {
      sendJson(res, 401, { error: 'Invalid Team ID or Access Code' });
      return;
    }
    sendJson(res, 500, { error: 'Internal server error' });
    return;
  }

  sendJson(res, 200, {
    sessionToken,
    teamCode: rpcResult.team_code,
    teamName: rpcResult.team_name,
    expiresAt: rpcResult.expires_at,
  });
}

export async function handleHeartbeat(req, res, { sendJson }) {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const sessionToken = extractBearerToken(req);
  if (!sessionToken || sessionToken.length > MAX_ACCESS_CODE_LENGTH) {
    sendJson(res, 401, { error: 'Unauthorized' });
    return;
  }

  const ipAddress = getClientIp(req);
  const userAgent =
    typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'].slice(0, 512) : null;
  const tokenHash = hashSessionToken(sessionToken);
  const newExpiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  const supabase = getSupabaseAdminClient();

  const { data: rpcResult, error: rpcError } = await supabase.rpc(
    'heartbeat_session_atomic',
    {
      p_session_token_hash: tokenHash,
      p_new_expires_at: newExpiresAt,
      p_ip_address: ipAddress,
      p_user_agent: userAgent,
    }
  );

  if (rpcError) {
    sendJson(res, 500, { error: 'Internal server error' });
    return;
  }

  if (!rpcResult || rpcResult.ok !== true) {
    const code = rpcResult?.code;
    if (code === 'SESSION_EXPIRED') {
      sendJson(res, 401, { error: 'Session expired. Team is locked.' });
      return;
    }
    if (code === 'TEAM_NOT_ACTIVE') {
      sendJson(res, 403, { error: 'Team is not active' });
      return;
    }
    sendJson(res, 401, { error: 'Unauthorized' });
    return;
  }

  sendJson(res, 200, {
    ok: true,
    expiresAt: rpcResult.expires_at,
  });
}

export async function handleLockout(req, res, { readJsonBody, sendJson }) {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  let body = {};
  try {
    body = await readJsonBody(req);
  } catch (err) {
    if (err && typeof err === 'object' && Number.isInteger(err.statusCode)) {
      sendJson(res, err.statusCode, { error: err.message });
      return;
    }
    sendJson(res, 400, { error: 'Invalid JSON body' });
    return;
  }

  // Supports Authorization header (standard fetch) or body.sessionToken (sendBeacon on pagehide).
  const headerToken = extractBearerToken(req);
  const bodyToken = typeof body?.sessionToken === 'string' ? body.sessionToken.trim() : '';
  const sessionToken = headerToken || bodyToken;

  if (!sessionToken || sessionToken.length > MAX_ACCESS_CODE_LENGTH) {
    sendJson(res, 401, { error: 'Unauthorized' });
    return;
  }

  const allowedReasons = new Set([
    'tab_switch',
    'refresh',
    'pagehide',
    'browser_close',
    'manual_lockout',
  ]);
  const rawReason = typeof body?.reason === 'string' ? body.reason.trim().toLowerCase() : '';
  const reason = allowedReasons.has(rawReason) ? rawReason : 'session_lockout';

  const ipAddress = getClientIp(req);
  const userAgent =
    typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'].slice(0, 512) : null;
  const tokenHash = hashSessionToken(sessionToken);
  const supabase = getSupabaseAdminClient();

  const { data: rpcResult, error: rpcError } = await supabase.rpc(
    'lockout_session_atomic',
    {
      p_session_token_hash: tokenHash,
      p_reason: reason,
      p_ip_address: ipAddress,
      p_user_agent: userAgent,
    }
  );

  if (rpcError) {
    sendJson(res, 500, { error: 'Internal server error' });
    return;
  }

  if (!rpcResult || rpcResult.ok !== true) {
    sendJson(res, 401, { error: 'Unauthorized' });
    return;
  }

  sendJson(res, 200, {
    ok: true,
    locked: true,
  });
}

