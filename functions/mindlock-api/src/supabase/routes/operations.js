import { getSupabaseAdminClient } from '../../lib/supabase.js';
import { requireOrganiser } from '../middleware/requireOrganiser.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALID_QUALIFICATION_STATUSES = new Set(['pending', 'qualified', 'eliminated']);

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

async function logOpEvent(supabase, { teamId = null, eventType, description, adminId, req }) {
  try {
    await supabase.from('session_logs').insert({
      team_id: teamId,
      event_type: eventType,
      description,
      ip_address: getClientIp(req),
      user_agent: getUserAgent(req),
      admin_action: eventType,
      admin_id: adminId,
    });
  } catch {
    // Do not break operation if audit logging fails.
  }
}

export async function handleListHalls(req, res, { sendJson }) {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const organiser = await requireOrganiser(req, res, { sendJson });
  if (!organiser) return;

  const supabase = getSupabaseAdminClient();
  const [hallsRes, teamsRes] = await Promise.all([
    supabase
      .from('halls')
      .select('id, hall_name, capacity, is_active, created_at')
      .order('hall_name', { ascending: true }),
    supabase.from('teams').select('id, hall_id'),
  ]);

  if (hallsRes.error || teamsRes.error) {
    sendJson(res, 500, { error: 'Internal server error' });
    return;
  }

  const countByHall = new Map();
  for (const t of teamsRes.data || []) {
    if (t.hall_id) {
      countByHall.set(t.hall_id, (countByHall.get(t.hall_id) || 0) + 1);
    }
  }

  const halls = (hallsRes.data || []).map((h) => ({
    id: h.id,
    hallName: h.hall_name,
    capacity: h.capacity,
    isActive: h.is_active,
    assignedTeams: countByHall.get(h.id) || 0,
    createdAt: h.created_at,
  }));

  sendJson(res, 200, { halls, total: halls.length });
}

export async function handleCreateHall(req, res, { readJsonBody, sendJson }) {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const organiser = await requireOrganiser(req, res, { sendJson });
  if (!organiser) return;

  const body = await readJsonBody(req);
  const hallName = typeof body?.hallName === 'string' ? body.hallName.trim() : '';
  const hasCapacity = body?.capacity !== undefined && body?.capacity !== null && body?.capacity !== '';
  const capacity = hasCapacity ? Number(body.capacity) : null;

  if (!hallName || hallName.length > 100) {
    sendJson(res, 400, { error: 'Valid hallName (1-100 chars) is required' });
    return;
  }
  if (hasCapacity && (!Number.isInteger(capacity) || capacity < 1)) {
    sendJson(res, 400, { error: 'capacity must be a positive integer or null' });
    return;
  }

  const supabase = getSupabaseAdminClient();
  const { data, error } = await supabase
    .from('halls')
    .insert({ hall_name: hallName, capacity, is_active: true })
    .select('id, hall_name, capacity, is_active, created_at')
    .single();

  if (error) {
    if (error.code === '23505') {
      sendJson(res, 409, { error: 'A hall with this name already exists' });
      return;
    }
    sendJson(res, 500, { error: 'Internal server error' });
    return;
  }

  await logOpEvent(supabase, {
    eventType: 'hall_created',
    description: `Created hall ${data.hall_name} (capacity=${data.capacity ?? 'unlimited'})`,
    adminId: organiser.adminId,
    req,
  });

  sendJson(res, 201, {
    id: data.id,
    hallName: data.hall_name,
    capacity: data.capacity,
    isActive: data.is_active,
    createdAt: data.created_at,
  });
}

export async function handleUpdateHall(req, res, { readJsonBody, sendJson }, hallId) {
  if (req.method !== 'PATCH') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const organiser = await requireOrganiser(req, res, { sendJson });
  if (!organiser) return;

  if (!UUID_REGEX.test(hallId)) {
    sendJson(res, 400, { error: 'Invalid hall ID' });
    return;
  }

  const body = await readJsonBody(req);
  const updates = {};

  if (body?.hallName !== undefined) {
    const hallName = typeof body.hallName === 'string' ? body.hallName.trim() : '';
    if (!hallName || hallName.length > 100) {
      sendJson(res, 400, { error: 'Invalid hallName' });
      return;
    }
    updates.hall_name = hallName;
  }

  if (body?.capacity !== undefined) {
    if (body.capacity === null || body.capacity === '') {
      updates.capacity = null;
    } else {
      const cap = Number(body.capacity);
      if (!Number.isInteger(cap) || cap < 1) {
        sendJson(res, 400, { error: 'capacity must be a positive integer or null' });
        return;
      }
      updates.capacity = cap;
    }
  }

  if (body?.isActive !== undefined) {
    if (typeof body.isActive !== 'boolean') {
      sendJson(res, 400, { error: 'isActive must be a boolean' });
      return;
    }
    updates.is_active = body.isActive;
  }

  if (Object.keys(updates).length === 0) {
    sendJson(res, 400, { error: 'No fields provided to update' });
    return;
  }

  const supabase = getSupabaseAdminClient();
  const { data, error } = await supabase
    .from('halls')
    .update(updates)
    .eq('id', hallId)
    .select('id, hall_name, capacity, is_active, created_at')
    .maybeSingle();

  if (error) {
    if (error.code === '23505') {
      sendJson(res, 409, { error: 'A hall with this name already exists' });
      return;
    }
    sendJson(res, 500, { error: 'Internal server error' });
    return;
  }

  if (!data) {
    sendJson(res, 404, { error: 'Hall not found' });
    return;
  }

  await logOpEvent(supabase, {
    eventType: 'hall_updated',
    description: `Updated hall ${data.hall_name} (active=${data.is_active}, capacity=${data.capacity ?? 'unlimited'})`,
    adminId: organiser.adminId,
    req,
  });

  sendJson(res, 200, {
    id: data.id,
    hallName: data.hall_name,
    capacity: data.capacity,
    isActive: data.is_active,
    createdAt: data.created_at,
  });
}

export async function handleAssignTeamHall(req, res, { readJsonBody, sendJson }, teamId) {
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
  const hallId = body?.hallId === null || body?.hallId === undefined ? null : String(body.hallId).trim();

  if (hallId !== null && !UUID_REGEX.test(hallId)) {
    sendJson(res, 400, { error: 'Invalid hallId' });
    return;
  }

  const supabase = getSupabaseAdminClient();
  const { data: rpcResult, error: rpcError } = await supabase.rpc('assign_team_hall_atomic', {
    p_team_id: teamId,
    p_hall_id: hallId,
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
    if (code === 'HALL_NOT_FOUND' || code === 'TEAM_NOT_FOUND') {
      sendJson(res, 404, { error: code === 'HALL_NOT_FOUND' ? 'Hall not found' : 'Team not found' });
      return;
    }
    if (code === 'HALL_INACTIVE') {
      sendJson(res, 409, { error: 'Cannot assign team to an inactive hall' });
      return;
    }
    if (code === 'HALL_FULL') {
      sendJson(res, 409, { error: 'Hall has reached its maximum capacity' });
      return;
    }
    sendJson(res, 500, { error: 'Internal server error' });
    return;
  }

  sendJson(res, 200, {
    ok: true,
    teamId: rpcResult.team_id,
    hallId: rpcResult.hall_id,
    previousHallId: rpcResult.previous_hall_id,
  });
}

export async function handleListHallTeams(req, res, { sendJson }, hallId) {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const organiser = await requireOrganiser(req, res, { sendJson });
  if (!organiser) return;

  if (!UUID_REGEX.test(hallId)) {
    sendJson(res, 400, { error: 'Invalid hall ID' });
    return;
  }

  const supabase = getSupabaseAdminClient();
  const [hallRes, teamsRes] = await Promise.all([
    supabase.from('halls').select('id, hall_name, capacity, is_active').eq('id', hallId).maybeSingle(),
    supabase
      .from('teams')
      .select('id, team_code, team_name, leader_name, leader_email, member_count, status, checked_in, checked_in_at, qualification_status, final_rank')
      .eq('hall_id', hallId)
      .order('team_code', { ascending: true }),
  ]);

  if (hallRes.error || teamsRes.error) {
    sendJson(res, 500, { error: 'Internal server error' });
    return;
  }
  if (!hallRes.data) {
    sendJson(res, 404, { error: 'Hall not found' });
    return;
  }

  const teamIds = (teamsRes.data || []).map((t) => t.id);
  let members = [];
  if (teamIds.length > 0) {
    const membersRes = await supabase
      .from('team_members')
      .select('id, team_id, member_name, member_email, role, present, attendance_updated_at')
      .in('team_id', teamIds);
    if (membersRes.error) {
      sendJson(res, 500, { error: 'Internal server error' });
      return;
    }
    members = membersRes.data || [];
  }

  const membersByTeam = new Map();
  for (const m of members) {
    const list = membersByTeam.get(m.team_id) || [];
    list.push({
      id: m.id,
      name: m.member_name,
      email: m.member_email,
      role: m.role,
      present: m.present,
      attendanceUpdatedAt: m.attendance_updated_at,
    });
    membersByTeam.set(m.team_id, list);
  }

  const teams = (teamsRes.data || []).map((t) => ({
    id: t.id,
    teamCode: t.team_code,
    teamName: t.team_name,
    leaderName: t.leader_name,
    leaderEmail: t.leader_email,
    memberCount: t.member_count,
    status: t.status,
    checkedIn: t.checked_in,
    checkedInAt: t.checked_in_at,
    qualificationStatus: t.qualification_status,
    finalRank: t.final_rank,
    members: membersByTeam.get(t.id) || [],
  }));

  sendJson(res, 200, {
    hall: {
      id: hallRes.data.id,
      hallName: hallRes.data.hall_name,
      capacity: hallRes.data.capacity,
      isActive: hallRes.data.is_active,
    },
    teams,
    total: teams.length,
  });
}

export async function handleUpdateAttendance(req, res, { readJsonBody, sendJson }, teamId) {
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
  const memberId = typeof body?.memberId === 'string' ? body.memberId.trim() : '';
  const present = body?.present;

  if (!UUID_REGEX.test(memberId) || typeof present !== 'boolean') {
    sendJson(res, 400, { error: 'Valid memberId and boolean present are required' });
    return;
  }

  const supabase = getSupabaseAdminClient();
  const { data: rpcResult, error: rpcError } = await supabase.rpc(
    'update_member_attendance_atomic',
    {
      p_team_id: teamId,
      p_member_id: memberId,
      p_present: present,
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
    if (rpcResult?.code === 'TEAM_NOT_FOUND' || rpcResult?.code === 'MEMBER_NOT_FOUND') {
      sendJson(res, 404, { error: 'Team or member not found' });
      return;
    }
    sendJson(res, 500, { error: 'Internal server error' });
    return;
  }

  sendJson(res, 200, {
    ok: true,
    teamId: rpcResult.team_id,
    memberId: rpcResult.member_id,
    present: rpcResult.present,
    checkedIn: rpcResult.checked_in,
    checkedInAt: rpcResult.checked_in_at,
    presentCount: rpcResult.present_count,
    totalMembers: rpcResult.total_members,
  });
}

export async function handleUpdateQualification(req, res, { readJsonBody, sendJson }, teamId) {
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
  const status = typeof body?.status === 'string' ? body.status.trim().toLowerCase() : '';
  const reason = typeof body?.reason === 'string' ? body.reason.trim().slice(0, 300) : '';

  if (!VALID_QUALIFICATION_STATUSES.has(status) || !reason) {
    sendJson(res, 400, {
      error: 'Valid status (pending, qualified, or eliminated) and reason are required',
    });
    return;
  }

  const supabase = getSupabaseAdminClient();
  const { data: team, error: teamErr } = await supabase
    .from('teams')
    .select('id, team_code, qualification_status, final_rank')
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

  // Clear final_rank if a declared winner is moved out of 'qualified'.
  const updates = { qualification_status: status };
  if (status !== 'qualified' && team.final_rank !== null) {
    updates.final_rank = null;
    updates.winner_declared_at = null;
  }

  const { error: updateErr } = await supabase.from('teams').update(updates).eq('id', team.id);
  if (updateErr) {
    sendJson(res, 500, { error: 'Internal server error' });
    return;
  }

  await logOpEvent(supabase, {
    teamId: team.id,
    eventType: 'qualification_updated',
    description: `Qualification for ${team.team_code || team.id}: ${team.qualification_status} -> ${status} (${reason})`,
    adminId: organiser.adminId,
    req,
  });

  sendJson(res, 200, {
    ok: true,
    teamId: team.id,
    previousStatus: team.qualification_status,
    qualificationStatus: status,
  });
}

export async function handleDeclareWinners(req, res, { readJsonBody, sendJson }) {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const organiser = await requireOrganiser(req, res, { sendJson });
  if (!organiser) return;

  const body = await readJsonBody(req);
  const winners = Array.isArray(body?.winners) ? body.winners : null;
  const confirm = body?.confirm === true;
  const override = body?.override === true;

  if (!winners || winners.length === 0) {
    sendJson(res, 400, { error: 'winners array with at least one { teamId, rank } is required' });
    return;
  }

  for (const w of winners) {
    if (!UUID_REGEX.test(String(w?.teamId || '')) || !Number.isInteger(Number(w?.rank)) || Number(w.rank) < 1) {
      sendJson(res, 400, { error: 'Each winner must have a valid teamId UUID and positive integer rank' });
      return;
    }
  }

  const supabase = getSupabaseAdminClient();
  const { data: rpcResult, error: rpcError } = await supabase.rpc('declare_winners_atomic', {
    p_winners: winners.map((w) => ({ teamId: w.teamId, rank: Number(w.rank) })),
    p_confirm: confirm,
    p_override: override,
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
    if (code === 'CONFIRMATION_REQUIRED') {
      sendJson(res, 400, { error: 'Explicit confirm: true is required to declare winners' });
      return;
    }
    if (code === 'WINNERS_ALREADY_DECLARED') {
      sendJson(res, 409, { error: 'Winners already declared. Pass override: true to modify.' });
      return;
    }
    if (code === 'DUPLICATE_RANK' || code === 'DUPLICATE_TEAM') {
      sendJson(res, 409, { error: code === 'DUPLICATE_RANK' ? 'Duplicate winner rank' : 'Duplicate team in winners list' });
      return;
    }
    if (code === 'TEAM_NOT_FOUND') {
      sendJson(res, 404, { error: 'One or more winner teams not found' });
      return;
    }
    if (code === 'TEAM_NOT_QUALIFIED') {
      sendJson(res, 409, { error: 'Only qualified teams can be declared winners' });
      return;
    }
    sendJson(res, 400, { error: 'Invalid winners payload' });
    return;
  }

  sendJson(res, 200, {
    ok: true,
    overridden: rpcResult.overridden,
    count: rpcResult.count,
    declaredAt: rpcResult.declared_at,
  });
}

