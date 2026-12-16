import { getSupabaseAdminClient } from '../../lib/supabase.js';
import { hashSessionToken } from '../crypto.js';
import { requireOrganiser } from '../middleware/requireOrganiser.js';

const VALID_LEVEL_IDS = new Set(['L1', 'L2', 'L3']);
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_ANSWER_LENGTH = 500;
const MAX_TOKEN_LENGTH = 128;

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

export async function handleSubmitAnswer(req, res, { readJsonBody, sendJson }) {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const sessionToken = extractBearerToken(req);
  if (!sessionToken || sessionToken.length > MAX_TOKEN_LENGTH) {
    sendJson(res, 401, { error: 'Unauthorized' });
    return;
  }

  const body = await readJsonBody(req);
  const rawLevelId = typeof body?.levelId === 'string' ? body.levelId : body?.level;
  const levelId = typeof rawLevelId === 'string' ? rawLevelId.trim().toUpperCase() : '';
  const answer = typeof body?.answer === 'string' ? body.answer.trim() : '';

  if (!VALID_LEVEL_IDS.has(levelId) || !answer || answer.length > MAX_ANSWER_LENGTH) {
    sendJson(res, 400, {
      error: `Valid levelId (L1, L2, or L3) and answer (1-${MAX_ANSWER_LENGTH} chars) are required`,
    });
    return;
  }

  const tokenHash = hashSessionToken(sessionToken);
  const supabase = getSupabaseAdminClient();

  const { data: rpcResult, error: rpcError } = await supabase.rpc('submit_answer_atomic', {
    p_session_token_hash: tokenHash,
    p_level_id: levelId,
    p_answer: answer,
    p_ip_address: getClientIp(req),
    p_user_agent: getUserAgent(req),
  });

  if (rpcError) {
    sendJson(res, 500, { error: 'Internal server error' });
    return;
  }

  if (!rpcResult || rpcResult.ok !== true) {
    const code = rpcResult?.code;
    if (code === 'INVALID_SESSION') {
      sendJson(res, 401, { error: 'Unauthorized' });
      return;
    }
    if (code === 'SESSION_EXPIRED') {
      sendJson(res, 401, { error: 'Session expired. Team is locked.' });
      return;
    }
    if (code === 'TEAM_NOT_ACTIVE') {
      sendJson(res, 403, { error: 'Team is not active' });
      return;
    }
    if (code === 'INVALID_LEVEL') {
      sendJson(res, 400, { error: 'Invalid levelId' });
      return;
    }
    if (code === 'LEVEL_NOT_ACTIVE') {
      sendJson(res, 403, { error: 'Level is not active' });
      return;
    }
    if (code === 'LEVEL_NOT_OPEN') {
      sendJson(res, 403, { error: 'Level has not started yet' });
      return;
    }
    if (code === 'LEVEL_CLOSED') {
      sendJson(res, 403, { error: 'Level has ended' });
      return;
    }
    if (code === 'QUESTION_NOT_CONFIGURED') {
      sendJson(res, 503, { error: 'Level question is not configured yet' });
      return;
    }
    if (code === 'ALREADY_SOLVED') {
      sendJson(res, 409, { error: 'Level already solved' });
      return;
    }
    if (code === 'MAX_ATTEMPTS_REACHED') {
      sendJson(res, 403, { error: 'Maximum attempts reached' });
      return;
    }
    sendJson(res, 500, { error: 'Internal server error' });
    return;
  }

  sendJson(res, 200, {
    accepted: true,
    levelId: rpcResult.level_id,
    attemptNumber: rpcResult.attempt_number,
    attemptsRemaining: rpcResult.attempts_remaining,
    isCorrect: rpcResult.is_correct,
    marksAwarded: rpcResult.marks_awarded,
  });
}

export async function handleListSubmissions(req, res, { sendJson }, url) {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const organiser = await requireOrganiser(req, res, { sendJson });
  if (!organiser) return;

  const teamIdFilter = url.searchParams.get('teamId')?.trim() || '';
  const levelIdFilter = url.searchParams.get('levelId')?.trim().toUpperCase() || '';

  if (teamIdFilter && !UUID_REGEX.test(teamIdFilter)) {
    sendJson(res, 400, { error: 'Invalid teamId filter' });
    return;
  }
  if (levelIdFilter && !VALID_LEVEL_IDS.has(levelIdFilter)) {
    sendJson(res, 400, { error: 'Invalid levelId filter' });
    return;
  }

  const supabase = getSupabaseAdminClient();
  let query = supabase
    .from('submissions')
    .select('id, team_id, level_id, answer, is_correct, marks_awarded, attempt_number, submitted_at')
    .order('submitted_at', { ascending: false });

  if (teamIdFilter) query = query.eq('team_id', teamIdFilter);
  if (levelIdFilter) query = query.eq('level_id', levelIdFilter);

  const [subsRes, teamsRes] = await Promise.all([
    query,
    supabase.from('teams').select('id, team_code, team_name'),
  ]);

  if (subsRes.error || teamsRes.error) {
    sendJson(res, 500, { error: 'Internal server error' });
    return;
  }

  const teamsById = new Map((teamsRes.data || []).map((t) => [t.id, t]));
  const submissions = (subsRes.data || []).map((s) => {
    const t = teamsById.get(s.team_id);
    return {
      id: s.id,
      teamId: s.team_id,
      teamCode: t?.team_code || null,
      teamName: t?.team_name || null,
      levelId: s.level_id,
      answer: s.answer,
      isCorrect: s.is_correct,
      marksAwarded: s.marks_awarded,
      attemptNumber: s.attempt_number,
      submittedAt: s.submitted_at,
    };
  });

  sendJson(res, 200, { submissions, total: submissions.length });
}

export async function handleGetScores(req, res, { sendJson }) {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const organiser = await requireOrganiser(req, res, { sendJson });
  if (!organiser) return;

  const supabase = getSupabaseAdminClient();
  const [teamsRes, subsRes] = await Promise.all([
    supabase.from('teams').select('id, team_code, team_name, status'),
    supabase.from('submissions').select('team_id, level_id, is_correct, marks_awarded'),
  ]);

  if (teamsRes.error || subsRes.error) {
    sendJson(res, 500, { error: 'Internal server error' });
    return;
  }

  const scoreMap = new Map();
  for (const t of teamsRes.data || []) {
    scoreMap.set(t.id, {
      teamId: t.id,
      teamCode: t.team_code,
      teamName: t.team_name,
      status: t.status,
      levels: { L1: 0, L2: 0, L3: 0 },
      attemptsUsed: { L1: 0, L2: 0, L3: 0 },
      totalScore: 0,
    });
  }

  for (const s of subsRes.data || []) {
    const entry = scoreMap.get(s.team_id);
    if (!entry) continue;
    if (s.level_id in entry.attemptsUsed) {
      entry.attemptsUsed[s.level_id] += 1;
    }
    if (s.is_correct && s.level_id in entry.levels) {
      const marks = Number(s.marks_awarded) || 0;
      if (marks > entry.levels[s.level_id]) {
        entry.levels[s.level_id] = marks;
      }
    }
  }

  const scores = Array.from(scoreMap.values()).map((e) => ({
    ...e,
    totalScore: e.levels.L1 + e.levels.L2 + e.levels.L3,
  }));

  scores.sort((a, b) => b.totalScore - a.totalScore || (a.teamCode || '').localeCompare(b.teamCode || ''));

  const ranked = scores.map((entry, idx) => ({
    rank: idx + 1,
    ...entry,
  }));

  sendJson(res, 200, { scores: ranked, totalTeams: ranked.length });
}

