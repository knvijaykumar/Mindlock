import { getSupabaseAdminClient } from '../../lib/supabase.js';

const AUTHORISED_ORGANISER_EMAIL = 'vijaykumarkn20@gmail.com';
const ALLOWED_ADMIN_ROLES = new Set(['admin', 'organiser', 'organizer', 'super_admin']);

function extractBearerJwt(req) {
  const authHeader = req.headers['authorization'];
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }
  return '';
}

/**
 * Verifies a Supabase Auth JWT, enforces the authorised organiser email,
 * and confirms an active matching record in public.admin_users.
 * Sends a 401/403 JSON response and returns null on failure.
 */
export async function requireOrganiser(req, res, { sendJson }) {
  const jwt = extractBearerJwt(req);
  if (!jwt) {
    sendJson(res, 401, { error: 'Unauthorized' });
    return null;
  }

  const supabase = getSupabaseAdminClient();

  const { data: userData, error: authError } = await supabase.auth.getUser(jwt);
  const authUser = userData?.user;
  if (authError || !authUser || typeof authUser.email !== 'string') {
    sendJson(res, 401, { error: 'Unauthorized' });
    return null;
  }

  const verifiedEmail = authUser.email.trim().toLowerCase();
  if (verifiedEmail !== AUTHORISED_ORGANISER_EMAIL) {
    sendJson(res, 403, { error: 'Forbidden' });
    return null;
  }

  const { data: adminUser, error: adminError } = await supabase
    .from('admin_users')
    .select('id, name, email, role, is_active')
    .eq('email', AUTHORISED_ORGANISER_EMAIL)
    .maybeSingle();

  if (adminError) {
    sendJson(res, 500, { error: 'Internal server error' });
    return null;
  }

  if (!adminUser || adminUser.is_active !== true) {
    sendJson(res, 403, { error: 'Forbidden' });
    return null;
  }

  const role = typeof adminUser.role === 'string' ? adminUser.role.trim().toLowerCase() : '';
  if (!ALLOWED_ADMIN_ROLES.has(role)) {
    sendJson(res, 403, { error: 'Forbidden' });
    return null;
  }

  return {
    authUserId: authUser.id,
    adminId: adminUser.id,
    name: adminUser.name,
    email: adminUser.email,
    role: adminUser.role,
  };
}

