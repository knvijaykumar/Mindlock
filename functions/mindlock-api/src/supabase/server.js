import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { getSupabaseAdminClient } from '../lib/supabase.js';
import { handleHeartbeat, handleLockout, handleLogin } from './routes/auth.js';
import {
  handleGetScores,
  handleListSubmissions,
  handleSubmitAnswer,
} from './routes/submissions.js';
import {
  handleListScreenshots,
  handleUploadScreenshot,
} from './routes/screenshots.js';
import {
  handleAssignTeamHall,
  handleCreateHall,
  handleDeclareWinners,
  handleListHallTeams,
  handleListHalls,
  handleUpdateAttendance,
  handleUpdateHall,
  handleUpdateQualification,
} from './routes/operations.js';
import {
  handleGmailAuthorize,
  handleGoogleCallback,
} from './routes/gmailOauth.js';
import {
  handleAdminMe,
  handleAssignCredentials,
  handleConfigureLevel,
  handleDeleteLevelQuestion,
  handleListAdminLevels,
  handleListAuditLogs,
  handleListTeams,
  handleRegisterTeam,
  handleToggleLevelActive,
  handleUnlockTeam,
  handleUpsertLevelQuestion,
} from './routes/admin.js';
import { handleGetLevelsStatus } from './routes/levels.js';

const DEFAULT_PORT = 8787;
const DEFAULT_MAX_BODY_BYTES = 64 * 1024;
const HEALTH_CHECK_TIMEOUT_MS = 5000;
const DEFAULT_ALLOWED_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
];

function getAllowedOrigins() {
  const raw = process.env.CORS_ALLOWED_ORIGINS;
  if (!raw || !raw.trim()) {
    return new Set(DEFAULT_ALLOWED_ORIGINS);
  }
  return new Set(
    raw
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean)
  );
}

function getMaxBodyBytes() {
  const parsed = Number(process.env.MAX_BODY_BYTES);
  if (Number.isInteger(parsed) && parsed > 0) {
    return parsed;
  }
  return DEFAULT_MAX_BODY_BYTES;
}

function applyCorsHeaders(req, res, allowedOrigins) {
  const origin = req.headers.origin;
  if (origin && allowedOrigins.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Max-Age', '600');
}

export function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Length', Buffer.byteLength(body));
  res.end(body);
}

export function readJsonBody(req, maxBodyBytes = getMaxBodyBytes()) {
  return new Promise((resolve, reject) => {
    let totalBytes = 0;
    const chunks = [];

    req.on('data', (chunk) => {
      totalBytes += chunk.length;
      if (totalBytes > maxBodyBytes) {
        const err = new Error('Request body too large');
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        const err = new Error('Invalid JSON body');
        err.statusCode = 400;
        reject(err);
      }
    });

    req.on('error', (err) => {
      reject(err);
    });
  });
}

function handleHealthCheck(req, res) {
  const method = (req.method || 'GET').toUpperCase();
  console.log(`[health] ${method} ${req.url || '/'}`);

  if (method !== 'GET' && method !== 'HEAD') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const body = JSON.stringify({
    status: 'ok',
    service: 'MINDLOCK API',
  });
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Length', Buffer.byteLength(body));
  if (method === 'HEAD') {
    res.end();
    return;
  }
  res.end(body);
}

async function handleReadinessCheck(req, res) {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  let timeoutId;
  try {
    const supabase = getSupabaseAdminClient();
    const queryPromise = supabase
      .from('teams')
      .select('*', { count: 'exact', head: true })
      .abortSignal(AbortSignal.timeout(HEALTH_CHECK_TIMEOUT_MS));

    const timeoutPromise = new Promise((_, reject) => {
      timeoutId = setTimeout(() => {
        reject(new Error(`Supabase health check timed out after ${HEALTH_CHECK_TIMEOUT_MS}ms`));
      }, HEALTH_CHECK_TIMEOUT_MS);
    });

    const { error } = await Promise.race([queryPromise, timeoutPromise]);

    if (error) {
      console.error('Health check Supabase query error:', {
        code: error.code || null,
        message: error.message || 'Unknown Supabase error',
      });
      sendJson(res, 503, {
        status: 'error',
        service: 'MINDLOCK API',
        database: 'unavailable',
      });
      return;
    }

    sendJson(res, 200, {
      status: 'ok',
      service: 'MINDLOCK API',
      database: 'connected',
    });
  } catch (err) {
    console.error('Health check unexpected error:', err instanceof Error ? err.message : err);
    sendJson(res, 503, {
      status: 'error',
      service: 'MINDLOCK API',
      database: 'unavailable',
    });
  } finally {
    clearTimeout(timeoutId);
  }
}

export function createServer() {
  const allowedOrigins = getAllowedOrigins();

  return http.createServer(async (req, res) => {
    console.log(`[req] ${req.method || 'UNKNOWN'} ${req.url || '/'}`);
    try {
      applyCorsHeaders(req, res, allowedOrigins);

      const method = (req.method || 'GET').toUpperCase();
      if (method === 'OPTIONS') {
        res.statusCode = 204;
        res.end();
        return;
      }

      const rawUrl = req.url || '/';
      const normalizedInput = rawUrl.startsWith('//') ? `/${rawUrl.replace(/^\/+/, '')}` : rawUrl;
      const url = new URL(normalizedInput, 'http://localhost');
      const pathname = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, '') : url.pathname;

      if (pathname === '/health') {
        handleHealthCheck(req, res);
        return;
      }

      if (pathname === '/ready') {
        await handleReadinessCheck(req, res);
        return;
      }

      if (pathname === '/auth/login') {
        await handleLogin(req, res, { readJsonBody, sendJson });
        return;
      }

      if (pathname === '/auth/heartbeat') {
        await handleHeartbeat(req, res, { sendJson });
        return;
      }

      if (pathname === '/auth/lockout') {
        await handleLockout(req, res, { readJsonBody, sendJson });
        return;
      }

      if (pathname === '/admin/me') {
        await handleAdminMe(req, res, { sendJson });
        return;
      }

      if (pathname === '/admin/teams') {
        await handleListTeams(req, res, { sendJson });
        return;
      }

      if (pathname === '/admin/teams/register') {
        await handleRegisterTeam(req, res, { readJsonBody, sendJson });
        return;
      }

      const assignMatch = pathname.match(/^\/admin\/teams\/([^/]+)\/assign-credentials$/);
      if (assignMatch) {
        await handleAssignCredentials(req, res, { readJsonBody, sendJson }, assignMatch[1]);
        return;
      }

      const unlockMatch = pathname.match(/^\/admin\/teams\/([^/]+)\/unlock$/);
      if (unlockMatch) {
        await handleUnlockTeam(req, res, { readJsonBody, sendJson }, unlockMatch[1]);
        return;
      }

      if (pathname === '/admin/logs') {
        await handleListAuditLogs(req, res, { sendJson }, url);
        return;
      }

      if (pathname === '/levels/status') {
        await handleGetLevelsStatus(req, res, { sendJson });
        return;
      }

      if (pathname === '/admin/levels') {
        await handleListAdminLevels(req, res, { sendJson });
        return;
      }

      if (pathname === '/admin/levels/configure') {
        await handleConfigureLevel(req, res, { readJsonBody, sendJson }, null);
        return;
      }

      const levelMatch = pathname.match(/^\/admin\/levels\/([^/]+)$/);
      if (levelMatch) {
        await handleConfigureLevel(req, res, { readJsonBody, sendJson }, levelMatch[1]);
        return;
      }

      const questionMatch = pathname.match(/^\/admin\/levels\/([^/]+)\/question$/);
      if (questionMatch) {
        if (method === 'DELETE') {
          await handleDeleteLevelQuestion(req, res, { sendJson }, questionMatch[1]);
        } else {
          await handleUpsertLevelQuestion(req, res, { readJsonBody, sendJson }, questionMatch[1]);
        }
        return;
      }

      const toggleMatch = pathname.match(/^\/admin\/levels\/([^/]+)\/(activate|deactivate)$/);
      if (toggleMatch) {
        await handleToggleLevelActive(
          req,
          res,
          { sendJson },
          toggleMatch[1],
          toggleMatch[2] === 'activate'
        );
        return;
      }

      if (pathname === '/submissions/submit') {
        await handleSubmitAnswer(req, res, { readJsonBody, sendJson });
        return;
      }

      if (pathname === '/admin/submissions') {
        await handleListSubmissions(req, res, { sendJson }, url);
        return;
      }

      if (pathname === '/admin/scores') {
        await handleGetScores(req, res, { sendJson });
        return;
      }

      if (pathname === '/screenshots/upload') {
        await handleUploadScreenshot(req, res, { readJsonBody, sendJson });
        return;
      }

      if (pathname === '/admin/screenshots') {
        await handleListScreenshots(req, res, { sendJson }, url);
        return;
      }

      if (pathname === '/admin/halls') {
        if (method === 'GET') {
          await handleListHalls(req, res, { sendJson });
        } else {
          await handleCreateHall(req, res, { readJsonBody, sendJson });
        }
        return;
      }

      const hallTeamsMatch = pathname.match(/^\/admin\/halls\/([^/]+)\/teams$/);
      if (hallTeamsMatch) {
        await handleListHallTeams(req, res, { sendJson }, hallTeamsMatch[1]);
        return;
      }

      const hallMatch = pathname.match(/^\/admin\/halls\/([^/]+)$/);
      if (hallMatch) {
        await handleUpdateHall(req, res, { readJsonBody, sendJson }, hallMatch[1]);
        return;
      }

      const assignHallMatch = pathname.match(/^\/admin\/teams\/([^/]+)\/assign-hall$/);
      if (assignHallMatch) {
        await handleAssignTeamHall(req, res, { readJsonBody, sendJson }, assignHallMatch[1]);
        return;
      }

      const attendanceMatch = pathname.match(/^\/admin\/teams\/([^/]+)\/attendance$/);
      if (attendanceMatch) {
        await handleUpdateAttendance(req, res, { readJsonBody, sendJson }, attendanceMatch[1]);
        return;
      }

      const qualificationMatch = pathname.match(/^\/admin\/teams\/([^/]+)\/qualification$/);
      if (qualificationMatch) {
        await handleUpdateQualification(req, res, { readJsonBody, sendJson }, qualificationMatch[1]);
        return;
      }

      if (pathname === '/admin/winners/declare') {
        await handleDeclareWinners(req, res, { readJsonBody, sendJson });
        return;
      }

      if (pathname === '/admin/gmail/authorize') {
        await handleGmailAuthorize(req, res, { sendJson });
        return;
      }

      if (pathname === '/auth/google/callback') {
        await handleGoogleCallback(req, res, url);
        return;
      }

      sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      const statusCode =
        err && typeof err === 'object' && Number.isInteger(err.statusCode)
          ? err.statusCode
          : 500;
      const message = statusCode < 500 ? err.message : 'Internal server error';
      sendJson(res, statusCode, { error: message });
    }
  });
}

const isDirectExecution =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectExecution) {
  const port = Number(process.env.PORT) || DEFAULT_PORT;
  const server = createServer();
  server.listen(port, '0.0.0.0', () => {
    console.log(`MINDLOCK Supabase API listening on 0.0.0.0:${port}`);
  });
}

