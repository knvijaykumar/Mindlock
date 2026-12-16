import { createClient } from '@supabase/supabase-js';

let cachedClient = null;

function readSupabaseConfig() {
  const url = process.env.SUPABASE_URL?.trim();
  const serviceKey = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET_KEY ||
    ''
  ).trim();

  return { url, serviceKey };
}

export function isSupabaseConfigured() {
  const { url, serviceKey } = readSupabaseConfig();
  return Boolean(url && serviceKey);
}

/**
 * Returns a server-only Supabase admin client using the service role / secret key.
 * Never expose this client or its credentials to the frontend.
 */
export function getSupabaseAdminClient() {
  if (cachedClient) {
    return cachedClient;
  }

  const { url, serviceKey } = readSupabaseConfig();
  if (!url || !serviceKey) {
    throw new Error(
      'Missing Supabase backend configuration. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_SECRET_KEY) in backend environment variables.'
    );
  }

  cachedClient = createClient(url, serviceKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });

  return cachedClient;
}

