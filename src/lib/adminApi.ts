import { ApiError, getApiBaseUrl } from './api';

export interface AdminTeam {
  id: string;
  teamName: string;
  teamCode: string | null;
  leaderName: string;
  leaderEmail: string;
  memberCount: number;
  status: string;
  credentialsAssigned: boolean;
  createdAt: string;
  hallId: string | null;
  checkedIn: boolean;
  checkedInAt: string | null;
  qualificationStatus: 'pending' | 'qualified' | 'eliminated';
  finalRank: number | null;
  winnerDeclaredAt: string | null;
}

export interface RegisterTeamPayload {
  teamName: string;
  leaderName: string;
  leaderEmail: string;
  memberCount: number;
  members: Array<{ name: string; email: string }>;
}

export interface AssignCredentialsResponse {
  teamId: string;
  teamCode: string;
  accessCode: string;
  reissued: boolean;
}

export interface AdminHall {
  id: string;
  hallName: string;
  capacity: number | null;
  isActive: boolean;
  assignedTeams: number;
  createdAt: string;
}

export interface HallMember {
  id: string;
  name: string;
  email: string;
  role: string;
  present: boolean;
  attendanceUpdatedAt: string | null;
}

export interface HallTeamRoster {
  id: string;
  teamCode: string | null;
  teamName: string;
  leaderName: string;
  leaderEmail: string;
  memberCount: number;
  status: string;
  checkedIn: boolean;
  checkedInAt: string | null;
  qualificationStatus: 'pending' | 'qualified' | 'eliminated';
  finalRank: number | null;
  members: HallMember[];
}

export interface AdminLevel {
  levelId: 'L1' | 'L2' | 'L3';
  levelName: string;
  startTime: string;
  endTime: string;
  durationMinutes: number;
  isActive: boolean;
  maxAttempts: number;
  question: {
    title: string;
    description: string;
    correctAnswer: string;
    updatedAt: string;
    updatedBy: string | null;
  } | null;
}

export interface AdminSubmission {
  id: string;
  teamId: string;
  teamCode: string | null;
  teamName: string | null;
  levelId: 'L1' | 'L2' | 'L3';
  answer: string;
  isCorrect: boolean;
  marksAwarded: number;
  attemptNumber: number;
  submittedAt: string;
}

export interface AdminScoreRow {
  rank: number;
  teamId: string;
  teamCode: string | null;
  teamName: string;
  status: string;
  levels: { L1: number; L2: number; L3: number };
  attemptsUsed: { L1: number; L2: number; L3: number };
  totalScore: number;
}

export interface AdminScreenshot {
  id: string;
  teamId: string;
  teamCode: string | null;
  teamName: string | null;
  mimeType: string;
  fileSizeBytes: number;
  createdAt: string;
  signedUrl: string | null;
  expiresInSeconds: number;
}

export interface AdminAuditLog {
  id: string;
  teamId: string | null;
  teamCode: string | null;
  teamName: string | null;
  eventType: string;
  description: string | null;
  createdAt: string;
  ipAddress: string | null;
  userAgent: string | null;
  adminAction: string | null;
  adminId: string | null;
}

async function adminFetch<T>(
  jwt: string,
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const baseUrl = getApiBaseUrl();
  const headers: Record<string, string> = {
    Authorization: `Bearer ${jwt}`,
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
  };

  const response = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers,
  });

  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const message =
      payload &&
      typeof payload === 'object' &&
      'error' in payload &&
      typeof (payload as { error?: unknown }).error === 'string'
        ? (payload as { error: string }).error
        : `Request failed (HTTP ${response.status})`;
    throw new ApiError(message, response.status);
  }

  return payload as T;
}

export const adminApi = {
  listTeams: (jwt: string) =>
    adminFetch<{ teams: AdminTeam[]; total: number }>(jwt, '/admin/teams'),

  registerTeam: (jwt: string, payload: RegisterTeamPayload) =>
    adminFetch<AdminTeam>(jwt, '/admin/teams/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  assignCredentials: (jwt: string, teamId: string, reissue = false) =>
    adminFetch<AssignCredentialsResponse>(jwt, `/admin/teams/${teamId}/assign-credentials`, {
      method: 'POST',
      body: JSON.stringify({ reissue }),
    }),

  unlockTeam: (jwt: string, teamId: string, reason: string) =>
    adminFetch<{ ok: boolean; teamId: string; status: string }>(
      jwt,
      `/admin/teams/${teamId}/unlock`,
      {
        method: 'POST',
        body: JSON.stringify({ reason }),
      }
    ),

  listHalls: (jwt: string) =>
    adminFetch<{ halls: AdminHall[]; total: number }>(jwt, '/admin/halls'),

  createHall: (jwt: string, payload: { hallName: string; capacity: number | null }) =>
    adminFetch<AdminHall>(jwt, '/admin/halls', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateHall: (
    jwt: string,
    hallId: string,
    payload: { hallName?: string; capacity?: number | null; isActive?: boolean }
  ) =>
    adminFetch<AdminHall>(jwt, `/admin/halls/${hallId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  assignTeamHall: (jwt: string, teamId: string, hallId: string | null) =>
    adminFetch<{ ok: boolean; teamId: string; hallId: string | null }>(
      jwt,
      `/admin/teams/${teamId}/assign-hall`,
      {
        method: 'POST',
        body: JSON.stringify({ hallId }),
      }
    ),

  listHallTeams: (jwt: string, hallId: string) =>
    adminFetch<{ hall: AdminHall; teams: HallTeamRoster[]; total: number }>(
      jwt,
      `/admin/halls/${hallId}/teams`
    ),

  updateAttendance: (jwt: string, teamId: string, memberId: string, present: boolean) =>
    adminFetch<{
      ok: boolean;
      checkedIn: boolean;
      presentCount: number;
      totalMembers: number;
    }>(jwt, `/admin/teams/${teamId}/attendance`, {
      method: 'POST',
      body: JSON.stringify({ memberId, present }),
    }),

  updateQualification: (
    jwt: string,
    teamId: string,
    status: 'pending' | 'qualified' | 'eliminated',
    reason: string
  ) =>
    adminFetch<{ ok: boolean; teamId: string; qualificationStatus: string }>(
      jwt,
      `/admin/teams/${teamId}/qualification`,
      {
        method: 'POST',
        body: JSON.stringify({ status, reason }),
      }
    ),

  declareWinners: (
    jwt: string,
    winners: Array<{ teamId: string; rank: number }>,
    confirm: boolean,
    override: boolean
  ) =>
    adminFetch<{ ok: boolean; overridden: boolean; count: number; declaredAt: string }>(
      jwt,
      '/admin/winners/declare',
      {
        method: 'POST',
        body: JSON.stringify({ winners, confirm, override }),
      }
    ),

  listLevels: (jwt: string) => adminFetch<{ levels: AdminLevel[] }>(jwt, '/admin/levels'),

  configureLevel: (
    jwt: string,
    levelId: 'L1' | 'L2' | 'L3',
    payload: {
      levelName: string;
      startTime: string;
      endTime: string;
      durationMinutes: number;
      isActive: boolean;
      maxAttempts: number;
    }
  ) =>
    adminFetch<AdminLevel>(jwt, `/admin/levels/${levelId}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  saveQuestion: (
    jwt: string,
    levelId: 'L1' | 'L2' | 'L3',
    payload: { questionTitle: string; questionDescription: string; correctAnswer: string }
  ) =>
    adminFetch<{ ok?: boolean; levelId: string }>(jwt, `/admin/levels/${levelId}/question`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  deleteQuestion: (jwt: string, levelId: 'L1' | 'L2' | 'L3') =>
    adminFetch<{ ok: boolean; deleted: boolean }>(jwt, `/admin/levels/${levelId}/question`, {
      method: 'DELETE',
    }),

  toggleLevelActive: (jwt: string, levelId: 'L1' | 'L2' | 'L3', active: boolean) =>
    adminFetch<{ ok: boolean; levelId: string; isActive: boolean }>(
      jwt,
      `/admin/levels/${levelId}/${active ? 'activate' : 'deactivate'}`,
      { method: 'POST' }
    ),

  listSubmissions: (jwt: string, filters: { teamId?: string; levelId?: string } = {}) => {
    const params = new URLSearchParams();
    if (filters.teamId) params.set('teamId', filters.teamId);
    if (filters.levelId) params.set('levelId', filters.levelId);
    const qs = params.toString();
    return adminFetch<{ submissions: AdminSubmission[]; total: number }>(
      jwt,
      `/admin/submissions${qs ? `?${qs}` : ''}`
    );
  },

  getScores: (jwt: string) =>
    adminFetch<{ scores: AdminScoreRow[]; totalTeams: number }>(jwt, '/admin/scores'),

  listScreenshots: (jwt: string, teamId?: string) => {
    const qs = teamId ? `?teamId=${encodeURIComponent(teamId)}` : '';
    return adminFetch<{ screenshots: AdminScreenshot[]; total: number }>(
      jwt,
      `/admin/screenshots${qs}`
    );
  },

  listAuditLogs: (
    jwt: string,
    filters: { teamId?: string; eventType?: string; from?: string; to?: string; page?: number; limit?: number } = {}
  ) => {
    const params = new URLSearchParams();
    if (filters.teamId) params.set('teamId', filters.teamId);
    if (filters.eventType) params.set('eventType', filters.eventType);
    if (filters.from) params.set('from', filters.from);
    if (filters.to) params.set('to', filters.to);
    if (filters.page) params.set('page', String(filters.page));
    if (filters.limit) params.set('limit', String(filters.limit));
    const qs = params.toString();
    return adminFetch<{
      logs: AdminAuditLog[];
      page: number;
      limit: number;
      total: number;
      totalPages: number;
    }>(jwt, `/admin/logs${qs ? `?${qs}` : ''}`);
  },

  authorizeGmail: (jwt: string) =>
    adminFetch<{ authorizationUrl: string; redirectUri: string; scope: string }>(
      jwt,
      '/admin/gmail/authorize'
    ),
};

