import { getSupabaseAdminClient } from '../../lib/supabase.js';
import { hashSessionToken } from '../crypto.js';

const MAX_TOKEN_LENGTH = 128;
const MAX_SCREENSHOTS = 2;
const LEVEL_ORDER = ['L1', 'L2', 'L3'];

function extractBearerToken(req) {
  const authHeader = req.headers['authorization'];
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }
  return '';
}

export async function handleGetLevelsStatus(req, res, { sendJson }) {
  if (req.method !== 'GET') {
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

  const now = new Date();
  if (new Date(session.expires_at) <= now) {
    sendJson(res, 401, { error: 'Session expired' });
    return;
  }

  const { data: team, error: teamErr } = await supabase
    .from('teams')
    .select('id, team_code, team_name, status')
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

  // Never select correct_answer, marks_awarded, or other teams' rows.
  const [membersRes, settingsRes, questionsRes, subsRes, shotsRes] = await Promise.all([
    supabase
      .from('team_members')
      .select('member_name, member_email, role')
      .eq('team_id', team.id)
      .order('role', { ascending: true }),
    supabase
      .from('level_settings')
      .select('level_id, level_name, start_time, end_time, duration_minutes, is_active, max_attempts'),
    supabase
      .from('level_questions')
      .select('level_id, question_title, question_description'),
    supabase
      .from('submissions')
      .select('level_id, is_correct')
      .eq('team_id', team.id),
    supabase
      .from('team_screenshots')
      .select('*', { count: 'exact', head: true })
      .eq('team_id', team.id),
  ]);

  if (membersRes.error || settingsRes.error || questionsRes.error || subsRes.error || shotsRes.error) {
    sendJson(res, 500, { error: 'Internal server error' });
    return;
  }

  const settingsByLevel = new Map((settingsRes.data || []).map((s) => [s.level_id, s]));
  const questionsByLevel = new Map((questionsRes.data || []).map((q) => [q.level_id, q]));

  const attemptsByLevel = { L1: 0, L2: 0, L3: 0 };
  const solvedByLevel = { L1: false, L2: false, L3: false };
  for (const s of subsRes.data || []) {
    if (s.level_id in attemptsByLevel) {
      attemptsByLevel[s.level_id] += 1;
      if (s.is_correct === true) {
        solvedByLevel[s.level_id] = true;
      }
    }
  }

  const levels = LEVEL_ORDER.map((levelId) => {
    const setting = settingsByLevel.get(levelId);
    const question = questionsByLevel.get(levelId);
    const maxAttempts = Math.min(Math.max(Number(setting?.max_attempts) || 5, 1), 5);
    const attemptsUsed = attemptsByLevel[levelId];
    const attemptsRemaining = Math.max(0, maxAttempts - attemptsUsed);
    const isSolved = solvedByLevel[levelId];

    const startTime = setting?.start_time || null;
    const endTime = setting?.end_time || null;
    const withinWindow =
      Boolean(setting?.is_active) &&
      Boolean(startTime) &&
      Boolean(endTime) &&
      now >= new Date(startTime) &&
      now <= new Date(endTime);

    let status = 'locked';
    if (isSolved) {
      status = 'completed';
    } else if (withinWindow && attemptsRemaining > 0) {
      status = 'active';
    } else if (attemptsUsed >= maxAttempts) {
      status = 'completed';
    }

    return {
      levelId,
      levelName: setting?.level_name || levelId,
      status,
      isActive: Boolean(setting?.is_active),
      startTime,
      endTime,
      durationMinutes: setting?.duration_minutes ?? null,
      maxAttempts,
      attemptsUsed,
      attemptsRemaining,
      solved: isSolved,
      question:
        status === 'active' && question
          ? {
              title: question.question_title,
              description: question.question_description,
            }
          : null,
    };
  });

  const screenshotsUploaded = shotsRes.count || 0;

  sendJson(res, 200, {
    serverTime: now.toISOString(),
    team: {
      teamCode: team.team_code,
      teamName: team.team_name,
      members: (membersRes.data || []).map((m) => ({
        name: m.member_name,
        email: m.member_email,
        role: m.role,
      })),
    },
    screenshots: {
      uploaded: screenshotsUploaded,
      remaining: Math.max(0, MAX_SCREENSHOTS - screenshotsUploaded),
    },
    levels,
  });
}

