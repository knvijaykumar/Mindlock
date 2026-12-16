import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let cachedClient: SupabaseClient | null = null;

function readPublicConfig() {
  const url = import.meta.env.VITE_SUPABASE_URL;
  const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  return {
    url: typeof url === 'string' ? url.trim() : '',
    publishableKey: typeof publishableKey === 'string' ? publishableKey.trim() : '',
  };
}

export function isSupabaseClientConfigured(): boolean {
  const { url, publishableKey } = readPublicConfig();
  return Boolean(url && publishableKey);
}

/**
 * Returns a browser-safe Supabase client using ONLY the public URL and publishable key.
 * Never pass a service-role or secret key to the frontend.
 */
export function getSupabaseClient(): SupabaseClient {
  if (cachedClient) {
    return cachedClient;
  }

  const { url, publishableKey } = readPublicConfig();
  if (!url || !publishableKey) {
    throw new Error(
      'Supabase Auth is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY in .env.'
    );
  }

  cachedClient = createClient(url, publishableKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
  });

  return cachedClient;
}

