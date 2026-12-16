import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import { getApiBaseUrl } from '../lib/api';
import { getSupabaseClient, isSupabaseClientConfigured } from '../lib/supabaseClient';

export interface OrganiserProfile {
  name: string;
  email: string;
  role: string;
}

interface AdminAuthContextValue {
  organiser: OrganiserProfile | null;
  accessToken: string | null;
  isChecking: boolean;
  authError: string | null;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
}

const AdminAuthContext = createContext<AdminAuthContextValue | null>(null);

async function verifyOrganiserWithBackend(jwt: string): Promise<OrganiserProfile> {
  const baseUrl = getApiBaseUrl();
  const response = await fetch(`${baseUrl}/admin/me`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${jwt}` },
  });

  if (response.status === 401) {
    throw new Error('Your organiser session has expired or is invalid.');
  }
  if (response.status === 403) {
    throw new Error('This account is not authorised to access the organiser console.');
  }
  if (!response.ok) {
    throw new Error('Unable to verify organiser access right now.');
  }

  const data = (await response.json()) as Partial<OrganiserProfile>;
  if (
    typeof data?.name !== 'string' ||
    typeof data?.email !== 'string' ||
    typeof data?.role !== 'string'
  ) {
    throw new Error('Received an unexpected response from the organiser server.');
  }

  return { name: data.name, email: data.email, role: data.role };
}

export function AdminAuthProvider({ children }: { children: ReactNode }) {
  const [organiser, setOrganiser] = useState<OrganiserProfile | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [isChecking, setIsChecking] = useState<boolean>(() => isSupabaseClientConfigured());
  const [authError, setAuthError] = useState<string | null>(null);

  const clearAuth = useCallback(() => {
    setOrganiser(null);
    setAccessToken(null);
  }, []);

  const verifyAndSetSession = useCallback(
    async (jwt: string | null | undefined, silentOnFailure = false) => {
      if (!jwt) {
        clearAuth();
        return;
      }

      try {
        const profile = await verifyOrganiserWithBackend(jwt);
        setOrganiser(profile);
        setAccessToken(jwt);
        setAuthError(null);
      } catch (err) {
        clearAuth();
        if (isSupabaseClientConfigured()) {
          await getSupabaseClient().auth.signOut().catch(() => {});
        }
        if (!silentOnFailure) {
          setAuthError(err instanceof Error ? err.message : 'Organiser verification failed.');
        }
      }
    },
    [clearAuth]
  );

  // Restore existing Supabase Auth session on mount and listen for token updates/expiry.
  useEffect(() => {
    if (!isSupabaseClientConfigured()) {
      setIsChecking(false);
      return;
    }

    const supabase = getSupabaseClient();
    let mounted = true;

    void (async () => {
      try {
        const { data } = await supabase.auth.getSession();
        if (mounted) {
          await verifyAndSetSession(data.session?.access_token, true);
        }
      } finally {
        if (mounted) setIsChecking(false);
      }
    })();

    const { data: subscription } = supabase.auth.onAuthStateChange((event, session) => {
      if (!mounted) return;
      if (event === 'SIGNED_OUT' || !session?.access_token) {
        clearAuth();
        return;
      }
      if (event === 'TOKEN_REFRESHED') {
        void verifyAndSetSession(session.access_token, false);
      }
    });

    return () => {
      mounted = false;
      subscription.subscription.unsubscribe();
    };
  }, [clearAuth, verifyAndSetSession]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      setAuthError(null);
      const supabase = getSupabaseClient();
      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });

      if (error || !data.session?.access_token) {
        throw new Error('Invalid organiser email or password.');
      }

      try {
        const profile = await verifyOrganiserWithBackend(data.session.access_token);
        setOrganiser(profile);
        setAccessToken(data.session.access_token);
      } catch (err) {
        clearAuth();
        await supabase.auth.signOut().catch(() => {});
        throw err;
      }
    },
    [clearAuth]
  );

  const signOut = useCallback(async () => {
    clearAuth();
    setAuthError(null);
    if (isSupabaseClientConfigured()) {
      await getSupabaseClient().auth.signOut().catch(() => {});
    }
  }, [clearAuth]);

  return (
    <AdminAuthContext.Provider
      value={{ organiser, accessToken, isChecking, authError, signIn, signOut }}
    >
      {children}
    </AdminAuthContext.Provider>
  );
}

export function useAdminAuth(): AdminAuthContextValue {
  const ctx = useContext(AdminAuthContext);
  if (!ctx) {
    throw new Error('useAdminAuth must be used within an AdminAuthProvider');
  }
  return ctx;
}

