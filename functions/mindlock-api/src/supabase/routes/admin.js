import { getSupabaseAdminClient } from '../../lib/supabase.js';
import { generateAccessCode, hashAccessCode } from '../crypto.js';
import { requireOrganiser } from '../middleware/requireOrganiser.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const VALID_LEVEL_IDS = new Set(['L1', 'L2', 'L3']);

async function logAdminEvent(supabase, { adminId, eventType, description, req }) {
  try {
    await supabase.from('session_logs').insert({
      team_id: null,
      event_type: eventType,
      description,
      ip_address: getClientIp(req),
      user_agent: getUserAgent(req),
      admin_action: eventType,
      admin_id: adminId,
    });
  } catch {
    // Do not break admin operations if audit logging fails.
  }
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

export async function handleAdminMe(req, res, { sendJson }) {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const organiser = await requireOrganiser(req, res, { sendJson });
  if (!organiser) {
    return;
  }

  sendJson(res, 200, {
    name: organiser.name,
    email: organiser.email,
    role: organiser.role,
  });
}

export async function handleRegisterTeam(req, res, { readJsonBody, sendJson }) {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const organiser = await requireOrganiser(req, res, { sendJson });
  if (!organiser) {
    return;
  }

  const body = await readJsonBody(req);
  const teamName = typeof body?.teamName === 'string' ? body.teamName.trim() : '';
  const leaderName = typeof body?.leaderName === 'string' ? body.leaderName.trim() : '';
  const leaderEmail =
    typeof body?.leaderEmail === 'string' ? body.leaderEmail.trim().toLowerCase() : '';
  const memberCount = Number(body?.memberCount);
  const rawMembers = Array.isArray(body?.members) ? body.members : null;

  if (
    !teamName ||
    teamName.length > 100 ||
    !leaderName ||
    leaderName.length > 100 ||
    !EMAIL_REGEX.test(leaderEmail) ||
    !Number.isInteger(memberCount) ||
    memberCount < 1 ||
    memberCount > 4 ||
    !rawMembers ||
    rawMembers.length !== memberCount
  ) {
    sendJson(res, 400, {
      error:
        'Valid teamName, leaderName, leaderEmail, memberCount (1-4), and matching members array are required',
    });
    return;
  }

  const members = [];
  for (const m of rawMembers) {
    const memberName =
      typeof m?.memberName === 'string'
        ? m.memberName.trim()
        : typeof m?.name === 'string'
          ? m.name.trim()
          : '';
    const memberEmail =
      typeof m?.memberEmail === 'string'
        ? m.memberEmail.trim().toLowerCase()
        : typeof m?.email === 'string'
          ? m.email.trim().toLowerCase()
          : '';

    if (!memberName || memberName.length > 100 || !EMAIL_REGEX.test(memberEmail)) {
      sendJson(res, 400, { error: 'Each member must include a valid name and email' });
      return;
    }
    members.push({ member_name: memberName, member_email: memberEmail });
  }

  const supabase = getSupabaseAdminClient();
  const { data: rpcResult, error: rpcError } = await supabase.rpc('register_team_atomic', {
    p_team_name: teamName,
    p_leader_name: leaderName,
    p_leader_email: leaderEmail,
    p_member_count: memberCount,
    p_members: members,
    p_admin_id: organiser.adminId,
    p_ip_address: getClientIp(req),
    p_user_agent: getUserAgent(req),
  });

  if (rpcError) {
    sendJson(res, 500, { error: 'Internal server error' });
    return;
  }

  if (!rpcResult || rpcResult.ok !== true) {
    const code = rpcResult?.code;
    if (code === 'MAX_TEAMS_REACHED') {
      sendJson(res, 409, { error: 'Maximum capacity of 120 teams reached' });
      return;
    }
    if (code === 'INVALID_MEMBER_COUNT' || code === 'INVALID_MEMBERS') {
      sendJson(res, 400, { error: 'Invalid team member details' });
      return;
    }
    sendJson(res, 500, { error: 'Internal server error' });
    return;
  }

  const t = rpcResult.team;
  sendJson(res, 201, {
    id: t.id,
    teamCode: t.team_code,
    teamName: t.team_name,
    leaderName: t.leader_name,
    leaderEmail: t.leader_email,
    memberCount: t.member_count,
    status: t.status,
    createdAt: t.created_at,
  });
}

export async function handleAssignCredentials(req, res, { readJsonBody, sendJson }, teamId) {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const organiser = await requireOrganiser(req, res, { sendJson });
  if (!organiser) {
    return;
  }

  if (!UUID_REGEX.test(teamId)) {
    sendJson(res, 400, { error: 'Invalid team ID' });
    return;
  }

  const body = await readJsonBody(req);
  const reissue = body?.reissue === true;

  const accessCode = generateAccessCode(10);
  const accessCodeHash = hashAccessCode(accessCode);

  const supabase = getSupabaseAdminClient();
  const { data: rpcResult, error: rpcError } = await supabase.rpc(
    'assign_team_credentials_atomic',
    {
      p_team_id: teamId,
      p_access_code_hash: accessCodeHash,
      p_reissue: reissue,
      p_admin_id: organiser.adminId,
      p_ip_address: getClientIp(req),
      p_user_agent: getUserAgent(req),
    }
  );

  if (rpcError) {
    sendJson(res, 500, { error: 'Internal server error' });
    return;
  }

  if (!rpcResult || rpcResult.ok !== true) {
    const code = rpcResult?.code;
    if (code === 'TEAM_NOT_FOUND') {
      sendJson(res, 404, { error: 'Team not found' });
      return;
    }
    if (code === 'CREDENTIALS_ALREADY_ASSIGNED') {
      sendJson(res, 409, {
        error: 'Credentials already assigned. Pass reissue: true to reissue.',
      });
      return;
    }
    sendJson(res, 500, { error: 'Internal server error' });
    return;
  }

  sendJson(res, 200, {
    teamId: rpcResult.team_id,
    teamCode: rpcResult.team_code,
    accessCode,
    reissued: rpcResult.reissued,
  });
}

export async function handleListTeams(req, res, { sendJson }) {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const organiser = await requireOrganiser(req, res, { sendJson });
  if (!organiser) {
    return;
  }

  const supabase = getSupabaseAdminClient();
  const { data: rows, error } = await supabase
    .from('teams')
    .select(
      'id, team_name, team_code, leader_name, leader_email, member_count, status, access_code_hash, created_at, hall_id, checked_in, checked_in_at, qualification_status, final_rank, winner_declared_at'
    )
    .order('created_at', { ascending: true });

  if (error) {
    sendJson(res, 500, { error: 'Internal server error' });
    return;
  }

  const teams = (rows || []).map((row) => ({
    id: row.id,
    teamName: row.team_name,
    teamCode: row.team_code,
    leaderName: row.leader_name,
    leaderEmail: row.leader_email,
    memberCount: row.member_count,
    status: row.status,
    credentialsAssigned: Boolean(row.access_code_hash),
    createdAt: row.created_at,
    hallId: row.hall_id ?? null,
    checkedIn: Boolean(row.checked_in),
    checkedInAt: row.checked_in_at ?? null,
    qualificationStatus: row.qualification_status || 'pending',
    finalRank: row.final_rank ?? null,
    winnerDeclaredAt: row.winner_declared_at ?? null,
  }));

  sendJson(res, 200, { teams, total: teams.length });
}

export async function handleListAdminLevels(req, res, { sendJson }) {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const organiser = await requireOrganiser(req, res, { sendJson });
  if (!organiser) return;

  const supabase = getSupabaseAdminClient();
  const [settingsRes, questionsRes] = await Promise.all([
    supabase
      .from('level_settings')
      .select('level_id, level_name, start_time, end_time, duration_minutes, is_active, max_attempts')
      .order('level_id', { ascending: true }),
    supabase
      .from('level_questions')
      .select('level_id, question_title, question_description, correct_answer, updated_at, updated_by')
      .order('level_id', { ascending: true }),
  ]);

  if (settingsRes.error || questionsRes.error) {
    sendJson(res, 500, { error: 'Internal server error' });
    return;
  }

  const questionsByLevel = new Map(
    (questionsRes.data || []).map((q) => [q.level_id, q])
  );

  const levels = (settingsRes.data || []).map((s) => {
    const q = questionsByLevel.get(s.level_id);
    return {
      levelId: s.level_id,
      levelName: s.level_name,
      startTime: s.start_time,
      endTime: s.end_time,
      durationMinutes: s.duration_minutes,
      isActive: s.is_active,
      maxAttempts: s.max_attempts,
      question: q
        ? {
            title: q.question_title,
            description: q.question_description,
            correctAnswer: q.correct_answer,
            updatedAt: q.updated_at,
            updatedBy: q.updated_by,
          }
        : null,
    };
  });

  sendJson(res, 200, { levels });
}

export async function handleConfigureLevel(req, res, { readJsonBody, sendJson }, paramLevelId) {
  if (req.method !== 'POST' && req.method !== 'PUT') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const organiser = await requireOrganiser(req, res, { sendJson });
  if (!organiser) return;

  const body = await readJsonBody(req);
  const rawLevelId = paramLevelId || body?.levelId;
  const levelId = typeof rawLevelId === 'string' ? rawLevelId.trim().toUpperCase() : '';
  const levelName = typeof body?.levelName === 'string' ? body.levelName.trim() : '';
  const startTimeRaw = typeof body?.startTime === 'string' ? body.startTime.trim() : '';
  const endTimeRaw = typeof body?.endTime === 'string' ? body.endTime.trim() : '';
  const durationMinutes = Number(body?.durationMinutes);
  const maxAttempts = body?.maxAttempts === undefined ? 5 : Number(body.maxAttempts);
  const isActive = typeof body?.isActive === 'boolean' ? body.isActive : false;

  const startMs = Date.parse(startTimeRaw);
  const endMs = Date.parse(endTimeRaw);

  if (
    !VALID_LEVEL_IDS.has(levelId) ||
    !levelName ||
    levelName.length > 150 ||
    !Number.isFinite(startMs) ||
    !Number.isFinite(endMs) ||
    endMs <= startMs ||
    !Number.isInteger(durationMinutes) ||
    durationMinutes < 1 ||
    !Number.isInteger(maxAttempts) ||
    maxAttempts < 1
  ) {
    sendJson(res, 400, {
      error:
        'Valid levelId (L1/L2/L3), levelName, startTime, endTime (> startTime), durationMinutes (>=1), and maxAttempts (>=1) are required',
    });
    return;
  }

  const supabase = getSupabaseAdminClient();
  const { data, error } = await supabase
    .from('level_settings')
    .upsert(
      {
        level_id: levelId,
        level_name: levelName,
        start_time: new Date(startMs).toISOString(),
        end_time: new Date(endMs).toISOString(),
        duration_minutes: durationMinutes,
        is_active: isActive,
        max_attempts: maxAttempts,
      },
      { onConflict: 'level_id' }
    )
    .select('level_id, level_name, start_time, end_time, duration_minutes, is_active, max_attempts')
    .single();

  if (error) {
    sendJson(res, 500, { error: 'Internal server error' });
    return;
  }

  await logAdminEvent(supabase, {
    adminId: organiser.adminId,
    eventType: 'level_configured',
    description: `Configured level ${levelId} (${levelName}), active=${isActive}, max_attempts=${maxAttempts}`,
    req,
  });

  sendJson(res, 200, {
    levelId: data.level_id,
    levelName: data.level_name,
    startTime: data.start_time,
    endTime: data.end_time,
    durationMinutes: data.duration_minutes,
    isActive: data.is_active,
    maxAttempts: data.max_attempts,
  });
}

export async function handleUpsertLevelQuestion(req, res, { readJsonBody, sendJson }, paramLevelId) {
  if (req.method !== 'POST' && req.method !== 'PUT') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const organiser = await requireOrganiser(req, res, { sendJson });
  if (!organiser) return;

  const levelId = typeof paramLevelId === 'string' ? paramLevelId.trim().toUpperCase() : '';
  if (!VALID_LEVEL_IDS.has(levelId)) {
    sendJson(res, 400, { error: 'Valid levelId (L1, L2, or L3) is required' });
    return;
  }

  const body = await readJsonBody(req);
  const title = typeof body?.questionTitle === 'string' ? body.questionTitle.trim() : '';
  const description =
    typeof body?.questionDescription === 'string' ? body.questionDescription.trim() : '';
  const correctAnswer = typeof body?.correctAnswer === 'string' ? body.correctAnswer.trim() : '';

  if (!title || title.length > 200 || !description || !correctAnswer) {
    sendJson(res, 400, {
      error: 'Valid questionTitle, questionDescription, and correctAnswer are required',
    });
    return;
  }

  const supabase = getSupabaseAdminClient();
  const now = new Date().toISOString();

  const { data, error } = await supabase
    .from('level_questions')
    .upsert(
      {
        level_id: levelId,
        question_title: title,
        question_description: description,
        correct_answer: correctAnswer,
        updated_at: now,
        updated_by: organiser.adminId,
      },
      { onConflict: 'level_id' }
    )
    .select('level_id, question_title, question_description, updated_at, updated_by')
    .single();

  if (error) {
    sendJson(res, 500, { error: 'Internal server error' });
    return;
  }

  await logAdminEvent(supabase, {
    adminId: organiser.adminId,
    eventType: 'question_saved',
    description: `Saved question for ${levelId} (${title})`,
    req,
  });

  sendJson(res, 200, {
    levelId: data.level_id,
    questionTitle: data.question_title,
    questionDescription: data.question_description,
    updatedAt: data.updated_at,
    updatedBy: data.updated_by,
  });
}

export async function handleDeleteLevelQuestion(req, res, { sendJson }, paramLevelId) {
  if (req.method !== 'DELETE') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const organiser = await requireOrganiser(req, res, { sendJson });
  if (!organiser) return;

  const levelId = typeof paramLevelId === 'string' ? paramLevelId.trim().toUpperCase() : '';
  if (!VALID_LEVEL_IDS.has(levelId)) {
    sendJson(res, 400, { error: 'Valid levelId (L1, L2, or L3) is required' });
    return;
  }

  const supabase = getSupabaseAdminClient();
  const { data, error } = await supabase
    .from('level_questions')
    .delete()
    .eq('level_id', levelId)
    .select('level_id');

  if (error) {
    sendJson(res, 500, { error: 'Internal server error' });
    return;
  }

  if (!data || data.length === 0) {
    sendJson(res, 404, { error: 'Question not found for this level' });
    return;
  }

  await logAdminEvent(supabase, {
    adminId: organiser.adminId,
    eventType: 'question_deleted',
    description: `Deleted question for ${levelId}`,
    req,
  });

  sendJson(res, 200, { ok: true, levelId, deleted: true });
}

export async function handleToggleLevelActive(req, res, { sendJson }, paramLevelId, nextActive) {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const organiser = await requireOrganiser(req, res, { sendJson });
  if (!organiser) return;

  const levelId = typeof paramLevelId === 'string' ? paramLevelId.trim().toUpperCase() : '';
  if (!VALID_LEVEL_IDS.has(levelId)) {
    sendJson(res, 400, { error: 'Valid levelId (L1, L2, or L3) is required' });
    return;
  }

  const supabase = getSupabaseAdminClient();
  const { data, error } = await supabase
    .from('level_settings')
    .update({ is_active: nextActive })
    .eq('level_id', levelId)
    .select('level_id, is_active')
    .maybeSingle();

  if (error) {
    sendJson(res, 500, { error: 'Internal server error' });
    return;
  }

  if (!data) {
    sendJson(res, 404, { error: 'Level not configured' });
    return;
  }

  await logAdminEvent(supabase, {
    adminId: organiser.adminId,
    eventType: nextActive ? 'level_activated' : 'level_deactivated',
    description: `${nextActive ? 'Activated' : 'Deactivated'} ${levelId}`,
    req,
  });

  sendJson(res, 200, { ok: true, levelId: data.level_id, isActive: data.is_active });
}

export async function handleUnlockTeam(req, res, { readJsonBody, sendJson }, teamId) {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const organiser = await requireOrganiser(req, res, { sendJson });
  if (!organiser) return;

  if (!UUID_REGEX.test(teamId)) {
    sendJson(res, 400, { error: 'Invalid team ID' });
    return;
  }

  const body = await readJsonBody(req);
  const reason =
    typeof body?.reason === 'string' && body.reason.trim()
      ? body.reason.trim().slice(0, 200)
      : 'Manual organiser recovery';

  const supabase = getSupabaseAdminClient();

  const { data: team, error: teamErr } = await supabase
    .from('teams')
    .select('id, team_code, status')
    .eq('id', teamId)
    .maybeSingle();

  if (teamErr) {
    sendJson(res, 500, { error: 'Internal server error' });
    return;
  }

  if (!team) {
    sendJson(res, 404, { error: 'Team not found' });
    return;
  }

  if (team.status === 'completed') {
    sendJson(res, 409, { error: 'Completed teams cannot be unlocked' });
    return;
  }

  // Delete any stale session so a fresh login is possible without duplicate session conflict.
  const { error: deleteSessionErr } = await supabase
    .from('sessions')
    .delete()
    .eq('team_id', team.id);

  if (deleteSessionErr) {
    sendJson(res, 500, { error: 'Internal server error' });
    return;
  }

  const nextStatus = team.status === 'registered' ? 'registered' : 'active';
  const { error: updateTeamErr } = await supabase
    .from('teams')
    .update({ status: nextStatus })
    .eq('id', team.id);

  if (updateTeamErr) {
    sendJson(res, 500, { error: 'Internal server error' });
    return;
  }

  try {
    await supabase.from('session_logs').insert({
      team_id: team.id,
      event_type: 'organiser_unlock',
      description: `Organiser unlocked ${team.team_code || team.id}: ${reason}`,
      ip_address: getClientIp(req),
      user_agent: getUserAgent(req),
      admin_action: 'unlock_team',
      admin_id: organiser.adminId,
    });
  } catch {
    // Do not break recovery response if audit log fails.
  }

  sendJson(res, 200, {
    ok: true,
    teamId: team.id,
    teamCode: team.team_code,
    status: nextStatus,
  });
}

export async function handleListAuditLogs(req, res, { sendJson }, url) {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const organiser = await requireOrganiser(req, res, { sendJson });
  if (!organiser) return;

  const teamIdFilter = url.searchParams.get('teamId')?.trim() || '';
  const eventTypeFilter = url.searchParams.get('eventType')?.trim() || '';
  const fromFilter = url.searchParams.get('from')?.trim() || '';
  const toFilter = url.searchParams.get('to')?.trim() || '';
  const pageRaw = Number(url.searchParams.get('page') || 1);
  const limitRaw = Number(url.searchParams.get('limit') || 50);

  if (teamIdFilter && !UUID_REGEX.test(teamIdFilter)) {
    sendJson(res, 400, { error: 'Invalid teamId filter' });
    return;
  }
  if (fromFilter && !Number.isFinite(Date.parse(fromFilter))) {
    sendJson(res, 400, { error: 'Invalid from date filter' });
    return;
  }
  if (toFilter && !Number.isFinite(Date.parse(toFilter))) {
    sendJson(res, 400, { error: 'Invalid to date filter' });
    return;
  }

  const page = Number.isInteger(pageRaw) && pageRaw >= 1 ? pageRaw : 1;
  const limit = Number.isInteger(limitRaw) && limitRaw >= 1 ? Math.min(limitRaw, 100) : 50;
  const offset = (page - 1) * limit;

  const supabase = getSupabaseAdminClient();
  let query = supabase
    .from('session_logs')
    .select(
      'id, team_id, event_type, description, created_at, ip_address, user_agent, admin_action, admin_id',
      { count: 'exact' }
    )
    .order('created_at', { ascending: false })
    .range(offset, offset + limit - 1);

  if (teamIdFilter) query = query.eq('team_id', teamIdFilter);
  if (eventTypeFilter) query = query.eq('event_type', eventTypeFilter);
  if (fromFilter) query = query.gte('created_at', new Date(fromFilter).toISOString());
  if (toFilter) query = query.lte('created_at', new Date(toFilter).toISOString());

  const [logsRes, teamsRes] = await Promise.all([
    query,
    supabase.from('teams').select('id, team_code, team_name'),
  ]);

  if (logsRes.error || teamsRes.error) {
    sendJson(res, 500, { error: 'Internal server error' });
    return;
  }

  const teamsById = new Map((teamsRes.data || []).map((t) => [t.id, t]));
  const total = logsRes.count || 0;
  const logs = (logsRes.data || []).map((l) => {
    const t = l.team_id ? teamsById.get(l.team_id) : null;
    return {
      id: l.id,
      teamId: l.team_id,
      teamCode: t?.team_code || null,
      teamName: t?.team_name || null,
      eventType: l.event_type,
      description: l.description,
      createdAt: l.created_at,
      ipAddress: l.ip_address,
      userAgent: l.user_agent,
      adminAction: l.admin_action,
      adminId: l.admin_id,
    };
  });

  sendJson(res, 200, {
    logs,
    page,
    limit,
    total,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  });
}
