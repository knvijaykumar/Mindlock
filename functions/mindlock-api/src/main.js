import crypto from 'node:crypto';
import { Client, TablesDB, Account, Query, ID } from 'node-appwrite';

const SESSION_TTL_MS = 2 * 60 * 1000;
const TEAMS_TABLE_ID = 'teams';
const SESSIONS_TABLE_ID = '6b201ebd0023f2c0b269';
const SESSION_LOGS_TABLE_ID = 'session_logs';
const TEAM_CODES_TABLE_ID = 'team_codes';
const ADMIN_USERS_TABLE_ID = 'admin_users';
const LEVEL_SETTINGS_TABLE_ID = 'level_settings';
const LEVEL_QUESTIONS_TABLE_ID = 'level_questions';
const SUBMISSIONS_TABLE_ID = 'submissions';
const ACCESS_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const LEVEL_MARKS = { L1: 30, L2: 40, L3: 30 };

function verifyAccessCode(accessCode, storedHash) {
  if (typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;

  const [, saltHex, keyHex] = parts;
  if (!saltHex || !keyHex) return false;

  try {
    const expectedKey = Buffer.from(keyHex, 'hex');
    const derivedKey = crypto.scryptSync(accessCode, saltHex, 64);
    if (expectedKey.length !== derivedKey.length) return false;
    return crypto.timingSafeEqual(expectedKey, derivedKey);
  } catch {
    return false;
  }
}

function hashAccessCode(accessCode) {
  const saltHex = crypto.randomBytes(16).toString('hex');
  const derivedKeyHex = crypto.scryptSync(accessCode, saltHex, 64).toString('hex');
  return `scrypt$${saltHex}$${derivedKeyHex}`;
}

function generateAccessCode(length = 10) {
  let code = '';
  for (let i = 0; i < length; i += 1) {
    code += ACCESS_CODE_ALPHABET[crypto.randomInt(0, ACCESS_CODE_ALPHABET.length)];
  }
  return code;
}

function deriveTeamCodeRowId(teamCode) {
  return crypto.createHash('sha256').update(teamCode.trim().toUpperCase()).digest('hex').slice(0, 36);
}

function formatTeamCode(num) {
  return `MIND-${String(num).padStart(3, '0')}`;
}

function deriveSessionRowId(teamId) {
  return crypto.createHash('sha256').update(teamId).digest('hex').slice(0, 36);
}

function parseJsonBody(req) {
  if (typeof req.body !== 'string') return req.body;
  return JSON.parse(req.body);
}

async function requireAdmin(req, res, endpoint, projectId, tablesDB, databaseId) {
  const authHeader = req.headers['authorization'] || '';
  const jwt = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!jwt) {
    res.json({ error: 'Unauthorized' }, 401);
    return null;
  }

  let authUser;
  try {
    const jwtClient = new Client()
      .setEndpoint(endpoint)
      .setProject(projectId)
      .setJWT(jwt);
    authUser = await new Account(jwtClient).get();
  } catch {
    res.json({ error: 'Unauthorized' }, 401);
    return null;
  }

  const adminResult = await tablesDB.listRows({
    databaseId,
    tableId: ADMIN_USERS_TABLE_ID,
    queries: [Query.equal('user_id', authUser.$id)],
  });

  const adminUser = adminResult.rows?.[0];
  if (!adminUser || adminUser.is_active !== true) {
    res.json({ error: 'Forbidden' }, 403);
    return null;
  }

  const role = typeof adminUser.role === 'string' ? adminUser.role.toLowerCase() : '';
  if (role && !['admin', 'organiser', 'organizer', 'super_admin'].includes(role)) {
    res.json({ error: 'Forbidden' }, 403);
    return null;
  }

  return adminUser;
}

async function logSessionEvent(
  tablesDB,
  databaseId,
  req,
  error,
  { teamId, eventType, description, adminAction = null, adminId = null }
) {
  try {
    await tablesDB.createRow({
      databaseId,
      tableId: SESSION_LOGS_TABLE_ID,
      rowId: ID.unique(),
      data: {
        team_id: teamId,
        event_type: eventType,
        description,
        created_at: new Date().toISOString(),
        ip_address: req.headers['x-forwarded-for'] || null,
        user_agent: req.headers['user-agent'] || null,
        admin_action: adminAction,
        admin_id: adminId,
      },
    });
  } catch (logErr) {
    error(`Failed to write session_logs: ${logErr.message}`);
  }
}

export default async ({ req, res, log, error }) => {
  const endpoint = process.env.APPWRITE_FUNCTION_API_ENDPOINT;
  const projectId = process.env.APPWRITE_FUNCTION_PROJECT_ID;
  const apiKey = req.headers['x-appwrite-key'];

  if (!endpoint || !projectId) {
    error('Missing APPWRITE_FUNCTION_API_ENDPOINT or APPWRITE_FUNCTION_PROJECT_ID.');
    return res.json({ error: 'Server configuration error' }, 500);
  }

  const client = new Client()
    .setEndpoint(endpoint)
    .setProject(projectId);

  if (apiKey) {
    client.setKey(apiKey);
  }

  const method = req.method?.toUpperCase();
  const path = req.path || '/';

  if (path === '/health') {
    if (method !== 'GET') {
      return res.json({ error: 'Method not allowed' }, 405);
    }

    log('Health check requested');
    return res.json({ status: 'ok', service: 'MINDLOCK API' }, 200);
  }

  if (path === '/auth/login') {
    if (method !== 'POST') {
      return res.json({ error: 'Method not allowed' }, 405);
    }

    const databaseId = process.env.DATABASE_ID;
    if (!databaseId) {
      error('Missing DATABASE_ID environment variable.');
      return res.json({ error: 'Server configuration error' }, 500);
    }

    let body = req.body;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch {
        return res.json({ error: 'Invalid JSON body' }, 400);
      }
    }

    const teamCode = typeof body?.teamCode === 'string' ? body.teamCode.trim() : '';
    const accessCode = typeof body?.accessCode === 'string' ? body.accessCode : '';

    if (!teamCode || !accessCode) {
      return res.json({ error: 'teamCode and accessCode are required' }, 400);
    }

    const tablesDB = new TablesDB(client);

    try {
      const teamResult = await tablesDB.listRows({
        databaseId,
        tableId: TEAMS_TABLE_ID,
        queries: [Query.equal('team_code', teamCode)],
      });

      const team = teamResult.rows?.[0];
      if (!team) {
        await logSessionEvent(tablesDB, databaseId, req, error, {
          teamId: 'UNKNOWN',
          eventType: 'login_failed',
          description: `Failed login: unknown team_code=${teamCode}`,
        });
        return res.json({ error: 'Invalid Team ID or Access Code' }, 401);
      }

      if (!verifyAccessCode(accessCode, team.access_code_hash)) {
        await logSessionEvent(tablesDB, databaseId, req, error, {
          teamId: team.$id,
          eventType: 'login_failed',
          description: 'Failed login: invalid access code',
        });
        return res.json({ error: 'Invalid Team ID or Access Code' }, 401);
      }

      if (team.status === 'locked' || team.status === 'completed') {
        await logSessionEvent(tablesDB, databaseId, req, error, {
          teamId: team.$id,
          eventType: 'login_blocked',
          description: `Login blocked: team status is ${team.status}`,
        });
        return res.json({ error: 'Team is not eligible to log in' }, 403);
      }

      if (team.status !== 'registered' && team.status !== 'active') {
        await logSessionEvent(tablesDB, databaseId, req, error, {
          teamId: team.$id,
          eventType: 'login_blocked',
          description: `Login blocked: unsupported team status ${team.status}`,
        });
        return res.json({ error: 'Team is not eligible to log in' }, 403);
      }

      const sessionToken = crypto.randomBytes(32).toString('hex');
      const sessionTokenHash = crypto.createHash('sha256').update(sessionToken).digest('hex');
      const sessionRowId = deriveSessionRowId(team.$id);
      const now = new Date().toISOString();
      const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();

      try {
        await tablesDB.createRow({
          databaseId,
          tableId: SESSIONS_TABLE_ID,
          rowId: sessionRowId,
          data: {
            team_id: team.$id,
            session_token_hash: sessionTokenHash,
            expires_at: expiresAt,
            last_heartbeat_at: now,
            created_at: now,
          },
        });
      } catch (createErr) {
        if (createErr.code === 409) {
          await logSessionEvent(tablesDB, databaseId, req, error, {
            teamId: team.$id,
            eventType: 'login_blocked_active_session',
            description: 'Login blocked: team already has an active session',
          });
          return res.json({ error: 'Team already has an active session' }, 409);
        }
        throw createErr;
      }

      if (team.status === 'registered') {
        try {
          await tablesDB.updateRow({
            databaseId,
            tableId: TEAMS_TABLE_ID,
            rowId: team.$id,
            data: { status: 'active' },
          });
        } catch (updateErr) {
          error(`Failed to activate team status: ${updateErr.message}`);
          try {
            await tablesDB.deleteRow({
              databaseId,
              tableId: SESSIONS_TABLE_ID,
              rowId: sessionRowId,
            });
          } catch (rollbackErr) {
            error(`Failed to rollback session row ${sessionRowId}: ${rollbackErr.message}`);
          }
          return res.json({ error: 'Internal server error' }, 500);
        }
      }

      await logSessionEvent(tablesDB, databaseId, req, error, {
        teamId: team.$id,
        eventType: 'login_success',
        description: 'Team logged in successfully',
      });

      return res.json(
        {
          sessionToken,
          teamCode: team.team_code,
          teamName: team.team_name,
          expiresAt,
        },
        200
      );
    } catch (err) {
      error(`Login error: ${err.message}`);
      return res.json({ error: 'Internal server error' }, 500);
    }
  }

  if (path === '/admin/assign-credentials') {
    if (method !== 'POST') {
      return res.json({ error: 'Method not allowed' }, 405);
    }

    const databaseId = process.env.DATABASE_ID;
    if (!databaseId) {
      error('Missing DATABASE_ID environment variable.');
      return res.json({ error: 'Server configuration error' }, 500);
    }

    const authHeader = req.headers['authorization'] || '';
    const jwt = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!jwt) {
      return res.json({ error: 'Unauthorized' }, 401);
    }

    let authUser;
    try {
      const jwtClient = new Client()
        .setEndpoint(endpoint)
        .setProject(projectId)
        .setJWT(jwt);
      authUser = await new Account(jwtClient).get();
    } catch {
      return res.json({ error: 'Unauthorized' }, 401);
    }

    const tablesDB = new TablesDB(client);

    try {
      const adminResult = await tablesDB.listRows({
        databaseId,
        tableId: ADMIN_USERS_TABLE_ID,
        queries: [Query.equal('user_id', authUser.$id)],
      });

      const adminUser = adminResult.rows?.[0];
      if (!adminUser || adminUser.is_active !== true) {
        return res.json({ error: 'Forbidden' }, 403);
      }

      const role = typeof adminUser.role === 'string' ? adminUser.role.toLowerCase() : '';
      if (role && !['admin', 'organiser', 'organizer', 'super_admin'].includes(role)) {
        return res.json({ error: 'Forbidden' }, 403);
      }

      let body = req.body;
      if (typeof body === 'string') {
        try {
          body = JSON.parse(body);
        } catch {
          return res.json({ error: 'Invalid JSON body' }, 400);
        }
      }

      const teamRowId = typeof body?.teamRowId === 'string' ? body.teamRowId.trim() : '';
      if (!teamRowId) {
        return res.json({ error: 'teamRowId is required' }, 400);
      }

      let team;
      try {
        team = await tablesDB.getRow({
          databaseId,
          tableId: TEAMS_TABLE_ID,
          rowId: teamRowId,
        });
      } catch (getErr) {
        if (getErr.code === 404) {
          return res.json({ error: 'Team not found' }, 404);
        }
        throw getErr;
      }

      if (team.status !== 'registered') {
        return res.json({ error: 'Team is not eligible for credential assignment' }, 409);
      }

      if (team.team_code || team.access_code_hash) {
        return res.json({ error: 'Team already has assigned credentials' }, 409);
      }

      const existingCodes = await tablesDB.listRows({
        databaseId,
        tableId: TEAM_CODES_TABLE_ID,
        queries: [Query.limit(1)],
      });

      const startNum = (existingCodes.total || 0) + 1;
      const now = new Date().toISOString();
      let assignedTeamCode = null;
      let assignedTeamCodeRowId = null;

      for (let num = startNum; num < startNum + 100; num += 1) {
        const candidateCode = formatTeamCode(num);
        const candidateRowId = deriveTeamCodeRowId(candidateCode);

        try {
          await tablesDB.createRow({
            databaseId,
            tableId: TEAM_CODES_TABLE_ID,
            rowId: candidateRowId,
            data: {
              team_id: teamRowId,
              created_at: now,
            },
          });
          assignedTeamCode = candidateCode;
          assignedTeamCodeRowId = candidateRowId;
          break;
        } catch (createErr) {
          if (createErr.code === 409) {
            continue;
          }
          throw createErr;
        }
      }

      if (!assignedTeamCode || !assignedTeamCodeRowId) {
        error('Failed to reserve a sequential Team ID.');
        return res.json({ error: 'Unable to assign Team ID' }, 500);
      }

      const accessCode = generateAccessCode();
      const accessCodeHash = hashAccessCode(accessCode);

      try {
        await tablesDB.updateRow({
          databaseId,
          tableId: TEAMS_TABLE_ID,
          rowId: teamRowId,
          data: {
            team_code: assignedTeamCode,
            access_code_hash: accessCodeHash,
          },
        });
      } catch (updateErr) {
        error(`Failed to update team ${teamRowId} with credentials: ${updateErr.message}`);
        try {
          await tablesDB.deleteRow({
            databaseId,
            tableId: TEAM_CODES_TABLE_ID,
            rowId: assignedTeamCodeRowId,
          });
        } catch (rollbackErr) {
          error(`Failed to rollback team_codes row ${assignedTeamCodeRowId}: ${rollbackErr.message}`);
        }
        return res.json({ error: 'Internal server error' }, 500);
      }

      await logSessionEvent(tablesDB, databaseId, req, error, {
        teamId: teamRowId,
        eventType: 'credentials_assigned',
        description: `Assigned Team ID ${assignedTeamCode}`,
        adminAction: 'assign_credentials',
        adminId: adminUser.$id,
      });

      return res.json(
        {
          teamRowId,
          teamCode: assignedTeamCode,
          accessCode,
        },
        200
      );
    } catch (err) {
      error(`Assign credentials error: ${err.message}`);
      return res.json({ error: 'Internal server error' }, 500);
    }
  }

  if (path === '/submissions/submit') {
    if (method !== 'POST') {
      return res.json({ error: 'Method not allowed' }, 405);
    }

    const databaseId = process.env.DATABASE_ID;
    if (!databaseId) {
      error('Missing DATABASE_ID environment variable.');
      return res.json({ error: 'Server configuration error' }, 500);
    }

    const authHeader = req.headers['authorization'] || '';
    const sessionToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!sessionToken) {
      return res.json({ error: 'Unauthorized' }, 401);
    }

    let body = req.body;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch {
        return res.json({ error: 'Invalid JSON body' }, 400);
      }
    }

    const rawLevel = typeof body?.levelId === 'string' ? body.levelId : body?.level;
    const levelId = typeof rawLevel === 'string' ? rawLevel.trim().toUpperCase() : '';
    const answer = typeof body?.answer === 'string' ? body.answer.trim() : '';
    if (!['L1', 'L2', 'L3'].includes(levelId) || !answer) {
      return res.json({ error: 'Valid levelId (L1, L2, or L3) and answer are required' }, 400);
    }

    const tablesDB = new TablesDB(client);
    const tokenHash = crypto.createHash('sha256').update(sessionToken).digest('hex');

    try {
      const sessionResult = await tablesDB.listRows({
        databaseId,
        tableId: SESSIONS_TABLE_ID,
        queries: [Query.equal('session_token_hash', tokenHash)],
      });

      const session = sessionResult.rows?.[0];
      if (!session) {
        return res.json({ error: 'Unauthorized' }, 401);
      }

      const now = new Date();
      if (new Date(session.expires_at) <= now) {
        return res.json({ error: 'Session expired' }, 401);
      }

      const team = await tablesDB.getRow({
        databaseId,
        tableId: TEAMS_TABLE_ID,
        rowId: session.team_id,
      });

      if (team.status !== 'active') {
        return res.json({ error: 'Team is not active' }, 403);
      }

      const levelResult = await tablesDB.listRows({
        databaseId,
        tableId: LEVEL_SETTINGS_TABLE_ID,
        queries: [Query.equal('level_id', levelId)],
      });

      const levelSetting = levelResult.rows?.[0];
      if (!levelSetting || levelSetting.is_active !== true) {
        return res.json({ error: 'Level is not active' }, 403);
      }

      if (levelSetting.start_time && now < new Date(levelSetting.start_time)) {
        return res.json({ error: 'Level is not open yet' }, 403);
      }

      if (levelSetting.end_time && now > new Date(levelSetting.end_time)) {
        return res.json({ error: 'Level is closed' }, 403);
      }

      const questionResult = await tablesDB.listRows({
        databaseId,
        tableId: LEVEL_QUESTIONS_TABLE_ID,
        queries: [Query.equal('level_id', levelId)],
      });

      const question = questionResult.rows?.[0];
      if (!question || typeof question.correct_answer !== 'string' || !question.correct_answer.trim()) {
        return res.json({ error: `${levelId} configuration is pending` }, 503);
      }

      const existingResult = await tablesDB.listRows({
        databaseId,
        tableId: SUBMISSIONS_TABLE_ID,
        queries: [Query.equal('team_id', team.$id), Query.equal('level_id', levelId)],
      });

      const existing = existingResult.rows || [];
      if (existing.some((s) => s.is_correct === true)) {
        return res.json({ error: 'Level already solved' }, 409);
      }

      const maxAttempts = Number(levelSetting.max_attempts) || 1;
      if (existing.length >= maxAttempts) {
        return res.json({ error: 'Maximum attempts reached' }, 403);
      }

      const attemptNumber = existing.length + 1;
      const isCorrect = answer.toLowerCase() === question.correct_answer.trim().toLowerCase();
      const marksAwarded = isCorrect ? LEVEL_MARKS[levelId] : 0;
      const attemptRowId = crypto
        .createHash('sha256')
        .update(`${team.$id}:${levelId}:${attemptNumber}`)
        .digest('hex')
        .slice(0, 36);

      try {
        await tablesDB.createRow({
          databaseId,
          tableId: SUBMISSIONS_TABLE_ID,
          rowId: attemptRowId,
          data: {
            team_id: team.$id,
            level_id: levelId,
            answer,
            is_correct: isCorrect,
            attempt_number: attemptNumber,
            submitted_at: now.toISOString(),
          },
        });
      } catch (createErr) {
        if (createErr.code === 409) {
          return res.json({ error: 'Concurrent submission detected, please retry' }, 409);
        }
        throw createErr;
      }

      return res.json(
        {
          levelId,
          attemptNumber,
          isCorrect,
          marksAwarded,
          remainingAttempts: Math.max(0, maxAttempts - attemptNumber),
        },
        200
      );
    } catch (err) {
      error(`Submission error: ${err.message}`);
      return res.json({ error: 'Internal server error' }, 500);
    }
  }

  if (path === '/admin/levels') {
    if (method !== 'GET') {
      return res.json({ error: 'Method not allowed' }, 405);
    }

    const databaseId = process.env.DATABASE_ID;
    if (!databaseId) {
      error('Missing DATABASE_ID environment variable.');
      return res.json({ error: 'Server configuration error' }, 500);
    }

    const tablesDB = new TablesDB(client);
    try {
      const adminUser = await requireAdmin(req, res, endpoint, projectId, tablesDB, databaseId);
      if (!adminUser) return;

      const [settingsRes, questionsRes] = await Promise.all([
        tablesDB.listRows({ databaseId, tableId: LEVEL_SETTINGS_TABLE_ID }),
        tablesDB.listRows({ databaseId, tableId: LEVEL_QUESTIONS_TABLE_ID }),
      ]);

      const questionsByLevel = new Map(
        (questionsRes.rows || []).map((q) => [q.level_id, q])
      );

      const levels = (settingsRes.rows || []).map((s) => {
        const q = questionsByLevel.get(s.level_id);
        return {
          levelId: s.level_id,
          levelName: s.level_name,
          startTime: s.start_time,
          endTime: s.end_time,
          durationMinutes: s.duration_minutes,
          isActive: s.is_active,
          maxAttempts: s.max_attempts,
          marks: LEVEL_MARKS[s.level_id] ?? 0,
          questionTitle: q?.question_title || null,
          questionDescription: q?.question_description || null,
          correctAnswer: q?.correct_answer || null,
        };
      });

      return res.json({ levels }, 200);
    } catch (err) {
      error(`Get admin levels error: ${err.message}`);
      return res.json({ error: 'Internal server error' }, 500);
    }
  }

  if (path === '/admin/levels/configure') {
    if (method !== 'POST') {
      return res.json({ error: 'Method not allowed' }, 405);
    }

    const databaseId = process.env.DATABASE_ID;
    if (!databaseId) {
      error('Missing DATABASE_ID environment variable.');
      return res.json({ error: 'Server configuration error' }, 500);
    }

    const tablesDB = new TablesDB(client);
    try {
      const adminUser = await requireAdmin(req, res, endpoint, projectId, tablesDB, databaseId);
      if (!adminUser) return;

      let body;
      try {
        body = parseJsonBody(req);
      } catch {
        return res.json({ error: 'Invalid JSON body' }, 400);
      }

      const levelId = typeof body?.levelId === 'string' ? body.levelId.trim().toUpperCase() : '';
      const questionTitle = typeof body?.questionTitle === 'string' ? body.questionTitle.trim() : '';
      const questionDescription =
        typeof body?.questionDescription === 'string' ? body.questionDescription.trim() : '';
      const correctAnswer = typeof body?.correctAnswer === 'string' ? body.correctAnswer.trim() : '';
      const startTime = typeof body?.startTime === 'string' ? body.startTime : null;
      const endTime = typeof body?.endTime === 'string' ? body.endTime : null;
      const maxAttempts = Number(body?.maxAttempts);
      const isActive = typeof body?.isActive === 'boolean' ? body.isActive : false;
      const overrideLock = body?.overrideLock === true;

      if (
        !['L1', 'L2', 'L3'].includes(levelId) ||
        !questionTitle ||
        !questionDescription ||
        !correctAnswer ||
        !Number.isInteger(maxAttempts) ||
        maxAttempts < 1
      ) {
        return res.json({ error: 'Invalid level configuration payload' }, 400);
      }

      const submissionsCheck = await tablesDB.listRows({
        databaseId,
        tableId: SUBMISSIONS_TABLE_ID,
        queries: [Query.equal('level_id', levelId), Query.limit(1)],
      });

      const hasSubmissions = (submissionsCheck.total || 0) > 0;
      const role = typeof adminUser.role === 'string' ? adminUser.role.toLowerCase() : '';
      if (hasSubmissions && !(role === 'super_admin' && overrideLock)) {
        return res.json(
          { error: 'Level already has submissions; super_admin override required' },
          409
        );
      }

      const existingSettings = await tablesDB.listRows({
        databaseId,
        tableId: LEVEL_SETTINGS_TABLE_ID,
        queries: [Query.equal('level_id', levelId)],
      });

      const settingData = {
        level_id: levelId,
        level_name: questionTitle,
        start_time: startTime,
        end_time: endTime,
        is_active: isActive,
        max_attempts: maxAttempts,
      };

      if (existingSettings.rows?.[0]) {
        await tablesDB.updateRow({
          databaseId,
          tableId: LEVEL_SETTINGS_TABLE_ID,
          rowId: existingSettings.rows[0].$id,
          data: settingData,
        });
      } else {
        await tablesDB.createRow({
          databaseId,
          tableId: LEVEL_SETTINGS_TABLE_ID,
          rowId: ID.unique(),
          data: settingData,
        });
      }

      const existingQuestions = await tablesDB.listRows({
        databaseId,
        tableId: LEVEL_QUESTIONS_TABLE_ID,
        queries: [Query.equal('level_id', levelId)],
      });

      const questionData = {
        level_id: levelId,
        question_title: questionTitle,
        question_description: questionDescription,
        correct_answer: correctAnswer,
        marks: LEVEL_MARKS[levelId],
        updated_at: new Date().toISOString(),
        updated_by: adminUser.$id,
      };

      if (existingQuestions.rows?.[0]) {
        await tablesDB.updateRow({
          databaseId,
          tableId: LEVEL_QUESTIONS_TABLE_ID,
          rowId: existingQuestions.rows[0].$id,
          data: questionData,
        });
      } else {
        await tablesDB.createRow({
          databaseId,
          tableId: LEVEL_QUESTIONS_TABLE_ID,
          rowId: ID.unique(),
          data: questionData,
        });
      }

      await logSessionEvent(tablesDB, databaseId, req, error, {
        teamId: 'ADMIN',
        eventType: hasSubmissions ? 'level_override_configured' : 'level_configured',
        description: `Configured ${levelId} (${questionTitle})`,
        adminAction: hasSubmissions ? 'override_configure_level' : 'configure_level',
        adminId: adminUser.$id,
      });

      return res.json({ ok: true, levelId, marks: LEVEL_MARKS[levelId] }, 200);
    } catch (err) {
      error(`Configure level error: ${err.message}`);
      return res.json({ error: 'Internal server error' }, 500);
    }
  }

  if (path === '/admin/levels/activate' || path === '/admin/levels/deactivate') {
    if (method !== 'POST') {
      return res.json({ error: 'Method not allowed' }, 405);
    }

    const databaseId = process.env.DATABASE_ID;
    if (!databaseId) {
      error('Missing DATABASE_ID environment variable.');
      return res.json({ error: 'Server configuration error' }, 500);
    }

    const tablesDB = new TablesDB(client);
    try {
      const adminUser = await requireAdmin(req, res, endpoint, projectId, tablesDB, databaseId);
      if (!adminUser) return;

      let body;
      try {
        body = parseJsonBody(req);
      } catch {
        return res.json({ error: 'Invalid JSON body' }, 400);
      }

      const levelId = typeof body?.levelId === 'string' ? body.levelId.trim().toUpperCase() : '';
      if (!['L1', 'L2', 'L3'].includes(levelId)) {
        return res.json({ error: 'Valid levelId (L1, L2, or L3) is required' }, 400);
      }

      const settingsRes = await tablesDB.listRows({
        databaseId,
        tableId: LEVEL_SETTINGS_TABLE_ID,
        queries: [Query.equal('level_id', levelId)],
      });

      const setting = settingsRes.rows?.[0];
      if (!setting) {
        return res.json({ error: `${levelId} is not configured` }, 404);
      }

      const nextActive = path === '/admin/levels/activate';
      await tablesDB.updateRow({
        databaseId,
        tableId: LEVEL_SETTINGS_TABLE_ID,
        rowId: setting.$id,
        data: { is_active: nextActive },
      });

      await logSessionEvent(tablesDB, databaseId, req, error, {
        teamId: 'ADMIN',
        eventType: nextActive ? 'level_activated' : 'level_deactivated',
        description: `${nextActive ? 'Activated' : 'Deactivated'} ${levelId}`,
        adminAction: nextActive ? 'activate_level' : 'deactivate_level',
        adminId: adminUser.$id,
      });

      return res.json({ ok: true, levelId, isActive: nextActive }, 200);
    } catch (err) {
      error(`Toggle level error: ${err.message}`);
      return res.json({ error: 'Internal server error' }, 500);
    }
  }

  return res.json({ error: 'Not found' }, 404);
};

