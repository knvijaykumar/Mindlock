import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import type { LoginResponse } from '../lib/api';

const SESSION_STORAGE_KEY = 'mindlock_team_session';

export interface TeamSession {
  sessionToken: string;
  teamCode: string;
  teamName: string;
  expiresAt: string;
}

interface SessionContextValue {
  session: TeamSession | null;
  setSession: (data: LoginResponse) => void;
  logout: () => void;
}

function readStoredSession(): TeamSession | null {
  try {
    const raw = window.localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<TeamSession>;
    if (
      typeof parsed?.sessionToken === 'string' &&
      parsed.sessionToken.length > 0 &&
      typeof parsed?.teamCode === 'string' &&
      typeof parsed?.teamName === 'string' &&
      typeof parsed?.expiresAt === 'string'
    ) {
      return {
        sessionToken: parsed.sessionToken,
        teamCode: parsed.teamCode,
        teamName: parsed.teamName,
        expiresAt: parsed.expiresAt,
      };
    }
    return null;
  } catch {
    return null;
  }
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSessionState] = useState<TeamSession | null>(() => readStoredSession());

  const setSession = useCallback((data: LoginResponse) => {
    const next: TeamSession = {
      sessionToken: data.sessionToken,
      teamCode: data.teamCode,
      teamName: data.teamName,
      expiresAt: data.expiresAt,
    };
    try {
      window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors; memory state still works.
    }
    setSessionState(next);
  }, []);

  const logout = useCallback(() => {
    try {
      window.localStorage.removeItem(SESSION_STORAGE_KEY);
    } catch {
      // ignore
    }
    setSessionState(null);
  }, []);

  return (
    <SessionContext.Provider value={{ session, setSession, logout }}>
      {children}
    </SessionContext.Provider>
  );
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) {
    throw new Error('useSession must be used within a SessionProvider');
  }
  return ctx;
}
