import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import type { LoginResponse } from '../lib/api';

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

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  // Stored strictly in React memory (never persisted to browser storage or cookies).
  const [session, setSessionState] = useState<TeamSession | null>(null);

  const setSession = useCallback((data: LoginResponse) => {
    setSessionState({
      sessionToken: data.sessionToken,
      teamCode: data.teamCode,
      teamName: data.teamName,
      expiresAt: data.expiresAt,
    });
  }, []);

  const logout = useCallback(() => {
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

