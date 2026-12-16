export interface LoginRequest {
  teamCode: string;
  accessCode: string;
}

export interface LoginResponse {
  sessionToken: string;
  teamCode: string;
  teamName: string;
  expiresAt: string;
}

export interface TeamMemberInfo {
  name: string;
  email: string;
  role: string;
}

export interface LevelQuestionInfo {
  title: string;
  description: string;
}

export interface LevelStatusItem {
  levelId: 'L1' | 'L2' | 'L3';
  levelName: string;
  status: 'locked' | 'active' | 'completed';
  isActive: boolean;
  startTime: string | null;
  endTime: string | null;
  durationMinutes: number | null;
  maxAttempts: number;
  attemptsUsed: number;
  attemptsRemaining: number;
  solved: boolean;
  question: LevelQuestionInfo | null;
}

export interface LevelsStatusResponse {
  serverTime: string;
  team: {
    teamCode: string;
    teamName: string;
    members: TeamMemberInfo[];
  };
  screenshots: {
    uploaded: number;
    remaining: number;
  };
  levels: LevelStatusItem[];
}

export interface SubmitAnswerResponse {
  accepted: boolean;
  levelId: 'L1' | 'L2' | 'L3';
  attemptNumber: number;
  attemptsRemaining: number;
  isCorrect: boolean;
}

export interface UploadScreenshotResponse {
  id: string;
  mimeType: string;
  fileSizeBytes: number;
  createdAt: string;
  screenshotsRemaining: number;
}

interface ErrorResponse {
  error?: string;
}

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export function getApiBaseUrl(): string {
  const rawUrl = import.meta.env.VITE_API_URL || import.meta.env.VITE_APPWRITE_FUNCTION_URL;
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new ApiError(
      'API URL is not configured. Set VITE_API_URL (or VITE_APPWRITE_FUNCTION_URL) in your .env file.',
      0
    );
  }
  return rawUrl.trim().replace(/\/+$/, '');
}

async function parseError(response: Response, fallback: string): Promise<string> {
  try {
    const payload = (await response.json()) as ErrorResponse;
    if (payload && typeof payload.error === 'string' && payload.error.trim()) {
      return payload.error;
    }
  } catch {
    // ignore JSON parse failure
  }
  return fallback;
}

function mapLoginErrorMessage(status: number, serverError?: string): string {
  if (status === 400) {
    return serverError || 'Please enter both your Team ID and Access Code.';
  }
  if (status === 401) {
    return 'Invalid Team ID or Access Code.';
  }
  if (status === 403) {
    return 'This team is locked or not eligible to log in. Contact an organiser.';
  }
  if (status === 409) {
    return 'This team already has an active session.';
  }
  if (status === 429) {
    return 'Too many login attempts. Please wait a moment and try again.';
  }
  if (status >= 500) {
    return 'Server error. Please try again or contact an organiser.';
  }
  return serverError || 'Unable to log in right now. Please try again.';
}

export async function loginTeam(credentials: LoginRequest): Promise<LoginResponse> {
  const baseUrl = getApiBaseUrl();

  let response: Response;
  try {
    response = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        teamCode: credentials.teamCode.trim(),
        accessCode: credentials.accessCode,
      }),
    });
  } catch {
    throw new ApiError('Unable to reach the MINDLOCK server. Check your connection and try again.', 0);
  }

  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const serverError =
      payload && typeof payload === 'object' && 'error' in payload && typeof (payload as ErrorResponse).error === 'string'
        ? (payload as ErrorResponse).error
        : undefined;
    throw new ApiError(mapLoginErrorMessage(response.status, serverError), response.status);
  }

  if (
    !payload ||
    typeof payload !== 'object' ||
    typeof (payload as LoginResponse).sessionToken !== 'string' ||
    typeof (payload as LoginResponse).teamCode !== 'string' ||
    typeof (payload as LoginResponse).teamName !== 'string' ||
    typeof (payload as LoginResponse).expiresAt !== 'string'
  ) {
    throw new ApiError('Received an unexpected response from the server.', 500);
  }

  return payload as LoginResponse;
}

export async function sendHeartbeat(sessionToken: string): Promise<{ ok: boolean; expiresAt: string }> {
  const baseUrl = getApiBaseUrl();
  const response = await fetch(`${baseUrl}/auth/heartbeat`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${sessionToken}` },
  });

  if (!response.ok) {
    const message = await parseError(response, 'Session expired or locked.');
    throw new ApiError(message, response.status);
  }

  return (await response.json()) as { ok: boolean; expiresAt: string };
}

export async function sendLockout(
  sessionToken: string,
  reason: 'tab_switch' | 'refresh' | 'pagehide' | 'browser_close' | 'manual_lockout'
): Promise<void> {
  const baseUrl = getApiBaseUrl();
  try {
    await fetch(`${baseUrl}/auth/lockout`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sessionToken}`,
      },
      body: JSON.stringify({ reason }),
      keepalive: true,
    });
  } catch {
    // Best-effort lockout request.
  }
}

export function sendLockoutBeacon(
  sessionToken: string,
  reason: 'tab_switch' | 'refresh' | 'pagehide' | 'browser_close'
): void {
  try {
    const baseUrl = getApiBaseUrl();
    const blob = new Blob([JSON.stringify({ sessionToken, reason })], {
      type: 'application/json',
    });
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      navigator.sendBeacon(`${baseUrl}/auth/lockout`, blob);
    }
  } catch {
    // Best-effort beacon only.
  }
}

export async function fetchLevelsStatus(sessionToken: string): Promise<LevelsStatusResponse> {
  const baseUrl = getApiBaseUrl();
  const response = await fetch(`${baseUrl}/levels/status`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${sessionToken}` },
  });

  if (!response.ok) {
    const message = await parseError(response, 'Unable to load challenge status.');
    throw new ApiError(message, response.status);
  }

  return (await response.json()) as LevelsStatusResponse;
}

export async function submitAnswer(
  sessionToken: string,
  levelId: 'L1' | 'L2' | 'L3',
  answer: string
): Promise<SubmitAnswerResponse> {
  const baseUrl = getApiBaseUrl();
  const response = await fetch(`${baseUrl}/submissions/submit`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${sessionToken}`,
    },
    body: JSON.stringify({ levelId, answer: answer.trim() }),
  });

  if (!response.ok) {
    const message = await parseError(response, 'Unable to submit your answer.');
    throw new ApiError(message, response.status);
  }

  // Intentionally omit marksAwarded from participant state/UI.
  const data = (await response.json()) as SubmitAnswerResponse;
  return {
    accepted: Boolean(data.accepted),
    levelId: data.levelId,
    attemptNumber: data.attemptNumber,
    attemptsRemaining: data.attemptsRemaining,
    isCorrect: Boolean(data.isCorrect),
  };
}

export async function uploadScreenshot(
  sessionToken: string,
  file: File
): Promise<UploadScreenshotResponse> {
  const baseUrl = getApiBaseUrl();
  const response = await fetch(`${baseUrl}/screenshots/upload`, {
    method: 'POST',
    headers: {
      'Content-Type': file.type,
      Authorization: `Bearer ${sessionToken}`,
    },
    body: file,
  });

  if (!response.ok) {
    const message = await parseError(response, 'Unable to upload screenshot.');
    throw new ApiError(message, response.status);
  }

  return (await response.json()) as UploadScreenshotResponse;
}
