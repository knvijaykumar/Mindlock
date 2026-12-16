import crypto from 'node:crypto';
import { getSupabaseAdminClient } from '../../lib/supabase.js';
import { hashSessionToken } from '../crypto.js';
import { requireOrganiser } from '../middleware/requireOrganiser.js';

const BUCKET_NAME = 'mindlock-screenshots';
const MAX_FILE_BYTES = 512000; // 500 KB
const MAX_JSON_UPLOAD_BYTES = 800 * 1024; // ~500 KB base64 + JSON overhead
const SIGNED_URL_TTL_SECONDS = 300; // 5 minutes
const MAX_TOKEN_LENGTH = 128;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MIME_TO_EXT = {
  'image/jpeg': ['jpg', 'jpeg'],
  'image/png': ['png'],
  'image/webp': ['webp'],
};

function extractBearerToken(req) {
  const authHeader = req.headers['authorization'];
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }
  return '';
}

function getClientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || null;
}

function getUserAgent(req) {
  return typeof req.headers['user-agent'] === 'string'
    ? req.headers['user-agent'].slice(0, 512)
    : null;
}

function readRawBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    let total = 0;
    let tooLarge = false;
    const chunks = [];

    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (tooLarge) {
        const err = new Error('File size exceeds maximum 500 KB limit');
        err.statusCode = 413;
        reject(err);
        return;
      }
      resolve(Buffer.concat(chunks));
    });

    req.on('error', reject);
  });
}

function detectImageMime(buf) {
  if (!buf || buf.length < 12) return null;

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  // WebP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }

  return null;
}

function validateFileName(fileName, mimeType) {
  if (!fileName) return true;
  if (typeof fileName !== 'string') return false;
  if (fileName.includes('..') || fileName.includes('/') || fileName.includes('\\')) {
    return false;
  }
  const parts = fileName.split('.');
  if (parts.length < 2) return false;
  const ext = parts[parts.length - 1].trim().toLowerCase();
  return MIME_TO_EXT[mimeType]?.includes(ext) ?? false;
}

export async function handleUploadScreenshot(req, res, { readJsonBody, sendJson }) {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const sessionToken = extractBearerToken(req);
  if (!sessionToken || sessionToken.length > MAX_TOKEN_LENGTH) {
    sendJson(res, 401, { error: 'Unauthorized' });
    return;
  }

  const tokenHash = hashSessionToken(sessionToken);
  const supabase = getSupabaseAdminClient();

  // Pre-verify session & active team before accepting/uploading any storage object.
  const { data: session, error: sessionErr } = await supabase
    .from('sessions')
    .select('team_id, expires_at')
    .eq('session_token_hash', tokenHash)
    .maybeSingle();

  if (sessionErr) {
    sendJson(res, 500, { error: 'Internal server error' });
    return;
  }

  if (!session) {
    sendJson(res, 401, { error: 'Unauthorized' });
    return;
  }

  if (new Date(session.expires_at) <= new Date()) {
    sendJson(res, 401, { error: 'Session expired' });
    return;
  }

  const { data: team, error: teamErr } = await supabase
    .from('teams')
    .select('id, status')
    .eq('id', session.team_id)
    .maybeSingle();

  if (teamErr) {
    sendJson(res, 500, { error: 'Internal server error' });
    return;
  }

  if (!team || team.status !== 'active') {
    sendJson(res, 403, { error: 'Team is not active' });
    return;
  }

  const contentTypeHeader = String(req.headers['content-type'] || '')
    .split(';')[0]
    .trim()
    .toLowerCase();

  let fileBuffer = null;
  let declaredMime = '';
  let fileName = '';

  if (contentTypeHeader === 'application/json') {
    const body = await readJsonBody(req, MAX_JSON_UPLOAD_BYTES);
    declaredMime = typeof body?.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : '';
    fileName = typeof body?.fileName === 'string' ? body.fileName.trim() : '';
    const base64 = typeof body?.fileBase64 === 'string' ? body.fileBase64.trim() : '';

    if (!base64) {
      sendJson(res, 400, { error: 'fileBase64 is required' });
      return;
    }

    try {
      fileBuffer = Buffer.from(base64, 'base64');
    } catch {
      sendJson(res, 400, { error: 'Invalid base64 image data' });
      return;
    }
  } else if (contentTypeHeader in MIME_TO_EXT) {
    declaredMime = contentTypeHeader;
    fileBuffer = await readRawBody(req, MAX_FILE_BYTES);
  } else {
    sendJson(res, 415, { error: 'Unsupported media type. Allowed: image/jpeg, image/png, image/webp' });
    return;
  }

  if (!fileBuffer || fileBuffer.length === 0) {
    sendJson(res, 400, { error: 'Image file is empty' });
    return;
  }

  if (fileBuffer.length > MAX_FILE_BYTES) {
    sendJson(res, 413, { error: 'File size exceeds maximum 500 KB limit' });
    return;
  }

  if (!(declaredMime in MIME_TO_EXT)) {
    sendJson(res, 415, { error: 'Unsupported MIME type. Allowed: image/jpeg, image/png, image/webp' });
    return;
  }

  if (fileName && !validateFileName(fileName, declaredMime)) {
    sendJson(res, 400, { error: 'Invalid file name or extension' });
    return;
  }

  const detectedMime = detectImageMime(fileBuffer);
  if (!detectedMime || detectedMime !== declaredMime) {
    sendJson(res, 400, { error: 'Invalid image file signature' });
    return;
  }

  const ext = MIME_TO_EXT[detectedMime][0];
  const storagePath = `${team.id}/${crypto.randomUUID()}.${ext}`;

  const { error: uploadErr } = await supabase.storage
    .from(BUCKET_NAME)
    .upload(storagePath, fileBuffer, {
      contentType: detectedMime,
      upsert: false,
    });

  if (uploadErr) {
    sendJson(res, 500, { error: 'Failed to store screenshot' });
    return;
  }

  const { data: rpcResult, error: rpcError } = await supabase.rpc('register_screenshot_atomic', {
    p_session_token_hash: tokenHash,
    p_storage_path: storagePath,
    p_file_size_bytes: fileBuffer.length,
    p_mime_type: detectedMime,
    p_ip_address: getClientIp(req),
    p_user_agent: getUserAgent(req),
  });

  if (rpcError || !rpcResult || rpcResult.ok !== true) {
    // Always remove the uploaded storage object if metadata registration fails.
    try {
      await supabase.storage.from(BUCKET_NAME).remove([storagePath]);
    } catch {
      // Best-effort cleanup.
    }

    if (rpcError) {
      sendJson(res, 500, { error: 'Internal server error' });
      return;
    }

    const code = rpcResult?.code;
    if (code === 'MAX_SCREENSHOTS_REACHED') {
      sendJson(res, 409, { error: 'Maximum of 2 screenshots per team reached' });
      return;
    }
    if (code === 'INVALID_SESSION' || code === 'SESSION_EXPIRED') {
      sendJson(res, 401, { error: 'Unauthorized' });
      return;
    }
    if (code === 'TEAM_NOT_ACTIVE') {
      sendJson(res, 403, { error: 'Team is not active' });
      return;
    }
    sendJson(res, 400, { error: 'Screenshot rejected' });
    return;
  }

  sendJson(res, 201, {
    id: rpcResult.id,
    mimeType: rpcResult.mime_type,
    fileSizeBytes: rpcResult.file_size_bytes,
    createdAt: rpcResult.created_at,
    screenshotsRemaining: rpcResult.screenshots_remaining,
  });
}

export async function handleListScreenshots(req, res, { sendJson }, url) {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const organiser = await requireOrganiser(req, res, { sendJson });
  if (!organiser) return;

  const teamIdFilter = url.searchParams.get('teamId')?.trim() || '';
  if (teamIdFilter && !UUID_REGEX.test(teamIdFilter)) {
    sendJson(res, 400, { error: 'Invalid teamId filter' });
    return;
  }

  const supabase = getSupabaseAdminClient();
  let query = supabase
    .from('team_screenshots')
    .select('id, team_id, storage_path, file_size_bytes, mime_type, created_at')
    .order('created_at', { ascending: false });

  if (teamIdFilter) {
    query = query.eq('team_id', teamIdFilter);
  }

  const [shotsRes, teamsRes] = await Promise.all([
    query,
    supabase.from('teams').select('id, team_code, team_name'),
  ]);

  if (shotsRes.error || teamsRes.error) {
    sendJson(res, 500, { error: 'Internal server error' });
    return;
  }

  const teamsById = new Map((teamsRes.data || []).map((t) => [t.id, t]));
  const screenshots = [];

  for (const row of shotsRes.data || []) {
    const team = teamsById.get(row.team_id);
    const { data: signed } = await supabase.storage
      .from(BUCKET_NAME)
      .createSignedUrl(row.storage_path, SIGNED_URL_TTL_SECONDS);

    screenshots.push({
      id: row.id,
      teamId: row.team_id,
      teamCode: team?.team_code || null,
      teamName: team?.team_name || null,
      mimeType: row.mime_type,
      fileSizeBytes: row.file_size_bytes,
      createdAt: row.created_at,
      signedUrl: signed?.signedUrl || null,
      expiresInSeconds: SIGNED_URL_TTL_SECONDS,
    });
  }

  try {
    await supabase.from('session_logs').insert({
      team_id: teamIdFilter || null,
      event_type: 'screenshots_viewed',
      description: `Organiser viewed ${screenshots.length} screenshot(s)`,
      ip_address: getClientIp(req),
      user_agent: getUserAgent(req),
      admin_action: 'view_screenshots',
      admin_id: organiser.adminId,
    });
  } catch {
    // Do not fail viewing if audit logging fails.
  }

  sendJson(res, 200, { screenshots, total: screenshots.length });
}

