import { serverSupabase } from './supabase.js';

export const DEFAULT_ADMIN_ROLES = new Set(['super_admin', 'store_manager', 'admin']);

function normalizeRole(role) {
  return String(role || '').trim().toLowerCase();
}

export function createHttpError(message, statusCode = 400, code = null, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  if (code) err.code = code;
  if (details) err.details = details;
  return err;
}

/**
 * Applies explicit CORS headers for authorized POS admin origins when configured
 * via POS_APP_URL / ALLOWED_POS_ORIGIN. Never weakens JWT Bearer auth checks.
 */
export function applyAdminCors(req, res) {
  const origin = req?.headers?.origin || req?.headers?.Origin;
  if (!origin || typeof res?.setHeader !== 'function') return false;

  const allowedRaw = [
    process.env.POS_APP_URL,
    process.env.ALLOWED_POS_ORIGIN,
    process.env.SITE_URL,
  ]
    .filter(Boolean)
    .flatMap((val) => String(val).split(','))
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  const normalizedOrigin = String(origin).trim().replace(/\/+$/, '');
  const isLocalDev = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(normalizedOrigin);

  if (isLocalDev || allowedRaw.includes(normalizedOrigin)) {
    res.setHeader('Access-Control-Allow-Origin', normalizedOrigin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  }

  if (req.method === 'OPTIONS') {
    res.status(204).json({});
    return true;
  }
  return false;
}

/**
 * Verifies the caller's Supabase Auth JWT and confirms their profile in public.profiles
 * is active and holds an authorized admin role. Never trusts client-supplied role claims.
 */
export async function requireAdminUser(
  req,
  {
    db = serverSupabase,
    allowedRoles = DEFAULT_ADMIN_ROLES,
    hasServiceRole = () => Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY),
  } = {}
) {
  if (!hasServiceRole()) {
    throw createHttpError(
      'Server is not configured with SUPABASE_SERVICE_ROLE_KEY.',
      500,
      'SERVER_CONFIG_ERROR'
    );
  }

  const authHeader = req?.headers?.authorization || req?.headers?.Authorization;
  if (!authHeader || typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    throw createHttpError('Authentication required.', 401, 'UNAUTHORIZED');
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    throw createHttpError('Invalid authorization token.', 401, 'UNAUTHORIZED');
  }

  const { data: authData, error: authErr } = await db.auth.getUser(token);
  const caller = authData?.user;
  if (authErr || !caller?.id) {
    throw createHttpError('Invalid or expired session.', 401, 'UNAUTHORIZED');
  }

  const { data: callerProfile, error: profErr } = await db
    .from('profiles')
    .select('id, email, full_name, role, is_active')
    .eq('id', caller.id)
    .maybeSingle();

  if (profErr || !callerProfile) {
    throw createHttpError('Forbidden: no admin profile found.', 403, 'FORBIDDEN');
  }

  const normalized = normalizeRole(callerProfile.role);
  const roleAllowed = allowedRoles instanceof Set
    ? allowedRoles.has(normalized)
    : Array.isArray(allowedRoles) && allowedRoles.map(normalizeRole).includes(normalized);

  if (callerProfile.is_active !== true || !roleAllowed) {
    throw createHttpError('Forbidden: active admin privilege required.', 403, 'FORBIDDEN');
  }

  return { caller, callerProfile };
}

/**
 * Resolves an optionally authenticated Supabase customer from Bearer JWT.
 * Returns null if unauthenticated or invalid.
 */
export async function resolveOptionalCustomerUser(req, { db = serverSupabase } = {}) {
  const authHeader = req?.headers?.authorization || req?.headers?.Authorization;
  if (!authHeader || typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    return null;
  }

  const token = authHeader.slice(7).trim();
  if (!token) return null;

  try {
    const { data, error } = await db.auth.getUser(token);
    if (!error && data?.user?.id) {
      return data.user;
    }
  } catch {
    // Guest fallback when no valid bearer token
  }
  return null;
}
